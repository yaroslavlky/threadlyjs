import { serve } from '@threadly/core'
import { parentTransport } from '@threadly/runtime'
import { actorHandler, type ActorFactory, type Constructor } from './actor.js'
import { decodeCall, packResult } from './codec.js'
import type { Callable } from './thread.js'

let currentSignal: AbortSignal | undefined

/** Read once inside a running worker task before starting cancellable operations. */
export function taskSignal(): AbortSignal {
  if (!currentSignal) throw new Error('taskSignal() requires an active worker task')
  return currentSignal
}

type Factory = (...captures: never[]) => Callable

export function expose(tasks: Record<string, Factory>, actors: Record<string, ActorFactory> = {}) {
  const handlers = Object.create(null) as Record<
    string,
    (input: unknown, signal: AbortSignal) => unknown
  >

  for (const [key, factory] of Object.entries(tasks)) {
    if (key.startsWith('actor:') || typeof factory !== 'function') {
      throw new TypeError('Invalid task factory: ' + key)
    }

    handlers[key] = async (input, signal) => {
      const { captures, args } = decodeCall(input)
      const handler = Reflect.apply(factory, undefined, captures)

      currentSignal = signal
      try {
        const result = await Reflect.apply(handler, undefined, args)
        return packResult(result, [...captures, ...args])
      } finally {
        currentSignal = undefined
      }
    }
  }

  for (const [key, factory] of Object.entries(actors)) {
    if (!key || typeof factory?.create !== 'function') throw new TypeError('Invalid actor factory')
    handlers['actor:' + key] = actorHandler(factory)
  }

  return serve(parentTransport(), handlers)
}

export function register(
  tasks: Record<string, Callable>,
  actors: Record<string, { ctor: Constructor; methods: readonly string[] }> = {},
) {
  const taskFactories: Record<string, Factory> = Object.create(null)
  for (const [key, handler] of Object.entries(tasks)) {
    if (typeof handler !== 'function') {
      throw new TypeError('Invalid registered task: ' + key)
    }
    taskFactories[key] = () => handler
  }

  const actorFactories: Record<string, ActorFactory> = Object.create(null)
  for (const [key, { ctor, methods }] of Object.entries(actors)) {
    actorFactories[key] = { create: () => ctor, methods }
  }

  return expose(taskFactories, actorFactories)
}
