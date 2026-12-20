import { Connection } from '@threadlyjs/scheduler'
import { createTransport, type WorkerSource } from '@threadlyjs/runtime'
import { pack, unpackResult } from '../worker/codec.js'
import type { Callable, Entry } from '../tasks/entry.js'
import { reserved, type Constructor } from './handler.js'

const mailboxLimit = 64
const shutdownTimeoutMs = 5_000

type MethodName<T, K extends keyof T> = T[K] extends Callable ? K & string : never

type RemoteMethod<T, K extends keyof T> = T[K] extends (...args: infer Args) => infer Result
  ? (...args: Args) => Promise<Awaited<Result>>
  : never

/** Asynchronous methods of a single worker-owned instance. Only registered methods are callable. @experimental */
export type Remote<T> = {
  readonly [K in keyof T as MethodName<T, K>]: RemoteMethod<T, K>
} & {
  /** Stop taking calls and drain the mailbox. Force closure after five seconds. */
  dispose(): Promise<void>
}

/**
 * Construct one instance in a dedicated worker. Calls run in submission order.
 * The mailbox accepts up to 64 calls including the active call. Worker loss
 * invalidates the handle. Inline classes require the compiler.
 * @experimental
 *
 * @example
 * ```ts
 * class Counter {
 *   #value = 0
 *   next() { return ++this.#value }
 * }
 *
 * const counter = await actor(Counter)
 * try {
 *   await counter.next()
 * } finally {
 *   await counter.dispose()
 * }
 * ```
 */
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

/** Compiler binding for a worker-owned actor. Worker loss invalidates the handle. @experimental */
export async function bindActor(
  source: WorkerSource,
  key: string,
  captures: unknown[],
  ...args: unknown[]
) {
  // Clone the whole graph once so a capture and a constructor argument can be aliases.
  const request = structuredClone({
    count: captures.length,
    values: pack([...captures, ...args]),
  })

  let workerError: Error | undefined
  const connection = new Connection(createTransport(source), (error) => {
    workerError = error
  })
  const registryKey = 'actor:' + key
  let methods: Set<string>
  try {
    methods = parseActorMethods(await connection.run(registryKey, request))
  } catch (error) {
    await connection.close()
    throw error
  }

  let pendingCalls = 0
  let mailboxTail = Promise.resolve()
  let closing: Promise<void> | undefined

  function dispose() {
    if (!closing) {
      const deadline = setTimeout(
        () => void connection.close(new Error('Actor shutdown timed out')),
        shutdownTimeoutMs,
      )
      closing = mailboxTail.then(() => connection.close()).finally(() => clearTimeout(deadline))
    }
    return closing
  }

  async function invoke(method: string, values: unknown[]) {
    if (workerError) throw workerError
    if (closing) throw new Error('Actor disposed')
    if (pendingCalls >= mailboxLimit) throw new Error('Actor mailbox is full')

    const input = pack(values)
    const args = structuredClone(input)

    pendingCalls++
    const call = mailboxTail.then(() => connection.run(registryKey, { method, args }))
    const release = () => {
      pendingCalls--
    }
    mailboxTail = call.then(release, release)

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
