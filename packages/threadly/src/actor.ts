import { Connection } from '@threadly/core'
import { createTransport, type WorkerSource } from '@threadly/runtime'
import { decodeCall, pack, packResult, unpack, unpackResult } from './codec.js'
import type { Entry } from './thread.js'

export type Constructor = new (...args: never[]) => object
export type Remote<T> = {
  readonly [
    K in keyof T as K extends string
      ? T[K] extends (...args: never[]) => unknown
        ? K
        : never
      : never
  ]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never
} & { dispose(): Promise<void> }

const reserved = new Set(['then', 'dispose', 'constructor', '__proto__', 'prototype'])
const mailboxLimit = 64

export type ActorFactory = {
  create: (...captures: never[]) => Constructor
  methods: readonly string[]
}

export function actorHandler({ create, methods: allowed }: ActorFactory) {
  let receiver: object | undefined
  const methods = new Map<string, (...args: never[]) => unknown>()

  return async (input: unknown) => {
    if (!receiver) {
      const { captures, args } = decodeCall(input)
      const ctor = Reflect.apply(create, undefined, captures)
      const prototype = ctor.prototype
      if (Object.getPrototypeOf(prototype) !== Object.prototype) {
        throw new TypeError('Actor inheritance is unsupported')
      }
      if (!Array.isArray(allowed)) throw new TypeError('Expected an actor method allowlist')
      for (const name of allowed) {
        if (typeof name !== 'string' || methods.has(name)) {
          throw new TypeError('Invalid actor method name')
        }
        const method = Object.getOwnPropertyDescriptor(prototype, name)?.value
        if (reserved.has(name) || typeof method !== 'function') {
          throw new TypeError('Unsupported actor member: ' + name)
        }
        methods.set(name, method)
      }

      const instance = Reflect.construct(ctor, args) as object
      if (Object.getPrototypeOf(instance) !== prototype) {
        throw new TypeError('Invalid actor instance')
      }
      for (const key of Object.getOwnPropertyNames(instance)) {
        const field = Object.getOwnPropertyDescriptor(instance, key)
        if (reserved.has(key) || methods.has(key) || typeof field?.value === 'function') {
          throw new TypeError('Unsupported actor field: ' + key)
        }
      }

      receiver = instance
      return [...methods.keys()]
    }

    if (
      !input ||
      typeof input !== 'object' ||
      !('method' in input) ||
      typeof input.method !== 'string' ||
      !('args' in input)
    ) {
      throw new TypeError('Invalid actor call')
    }

    const method = methods.get(input.method)
    if (!method) throw new Error('Unknown actor method')
    const args = unpack(input.args)
    return packResult(await Reflect.apply(method, receiver, args), args)
  }
}

export function actor<C extends Constructor>(
  target: C | Entry<C>,
  ...args: ConstructorParameters<C>
): Promise<Remote<InstanceType<C>>> {
  if (typeof target === 'function') {
    throw new TypeError(
      'Inline actor() requires the Threadly compiler. Use entry() for a registered class.',
    )
  }
  return bindActor(target.source, target.key, [], ...args) as Promise<Remote<InstanceType<C>>>
}

function parseActorMethods(names: unknown) {
  if (!Array.isArray(names)) throw new TypeError('Missing actor manifest')

  const methods = new Set<string>()
  for (const name of names) {
    if (typeof name !== 'string' || reserved.has(name) || methods.has(name)) {
      throw new TypeError('Invalid actor manifest')
    }
    methods.add(name)
  }
  return methods
}

/** Each handle owns a dedicated worker. Worker loss invalidates the handle. */
export async function bindActor(
  source: WorkerSource,
  key: string,
  captures: unknown[],
  ...args: unknown[]
) {
  const request = structuredClone({ count: captures.length, values: pack([...captures, ...args]) })

  let lost: Error | undefined
  const connection = new Connection(createTransport(source), (error) => {
    lost = error
  })
  const registryKey = 'actor:' + key
  let methods: Set<string>
  try {
    methods = parseActorMethods(await connection.run(registryKey, request))
  } catch (error) {
    await connection.close()
    throw error
  }

  let pending = 0
  let tail = Promise.resolve()
  let closing: Promise<void> | undefined

  function dispose() {
    if (!closing) {
      const deadline = setTimeout(
        () => void connection.close(new Error('Actor shutdown timed out')),
        5000,
      )
      closing = tail.then(() => connection.close()).finally(() => clearTimeout(deadline))
    }
    return closing
  }

  async function invoke(method: string, values: unknown[]) {
    if (lost) throw lost
    if (closing) throw new Error('Actor disposed')
    if (pending >= mailboxLimit) throw new Error('Actor mailbox is full')

    const input = pack(values)
    const args = structuredClone(input)

    pending++
    const call = tail.then(() => connection.run(registryKey, { method, args }))
    const release = () => {
      pending--
    }
    tail = call.then(release, release)

    return unpackResult(await call, input)
  }

  return new Proxy(Object.freeze(Object.create(null) as object), {
    get(_, key) {
      if (key === 'dispose') return dispose
      if (typeof key === 'string' && methods.has(key)) {
        return (...values: unknown[]) => invoke(key, values)
      }
    },
  })
}
