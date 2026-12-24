import { capabilities } from '@threadlyjs/runtime'
import { GraphScope } from '@threadlyjs/memory'
import { decodeCall, packResult, unpack } from '../worker/codec.js'

export type Constructor = new (...args: never[]) => object

export const reserved = new Set(['then', 'dispose', 'constructor', '__proto__', 'prototype'])

export type ActorFactory = {
  create: (...captures: never[]) => Constructor
  methods: readonly string[]
}

export function actorHandler({ create, methods: allowed }: ActorFactory) {
  const graphs = new GraphScope(true, capabilities().blocking)
  let receiver: object | undefined
  const methods = new Map<string, (...args: never[]) => unknown>()

  return async (input: unknown) => {
    if (!receiver) {
      const { captures, args } = await graphs.decode(() => decodeCall(input))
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
      input &&
      typeof input === 'object' &&
      'revokeGraphs' in input &&
      input.revokeGraphs === true
    ) {
      graphs.release()
      return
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
    const args = await graphs.decode(() => unpack(input.args))
    return packResult(await Reflect.apply(method, receiver, args), args)
  }
}
