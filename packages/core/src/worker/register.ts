import { resultFrame } from './frames.js'
import { GraphScope } from '@threadlyjs/memory'
import { serve } from '@threadlyjs/scheduler'
import { capabilities, parentTransport } from '@threadlyjs/runtime'
import { actorHandler, type ActorFactory, type Constructor } from '../actors/handler.js'
import { graphCodec, decodeCall, packResult, packBatchResults } from './codec.js'
import type { Callable } from '../tasks/entry.js'

let currentSignal: AbortSignal | undefined
let currentTransfers: ArrayBuffer[] | undefined

/**
 * Move worker-owned buffers with the result of the current task. Each buffer
 * must be unique and reachable from the returned data. All its views detach
 * when the reply is posted. Never transfer buffers needed by future calls.
 * @example
 * ```ts
 * const bytes = new Uint8Array(1024)
 * transferResult(bytes.buffer)
 * return bytes
 * ```
 */
export function transferResult(...buffers: ArrayBuffer[]): void {
  if (!currentTransfers) throw new Error('transferResult() requires an active worker task')
  currentTransfers.push(...buffers)
}

/** Read once inside a running worker task before starting cancellable operations. */
export function taskSignal(): AbortSignal {
  if (!currentSignal) throw new Error('taskSignal() requires an active worker task')
  return currentSignal
}

type Factory = (...captures: never[]) => Callable

async function invoke(factory: Factory, input: unknown, graphs?: GraphScope) {
  const { values, captures, args } = graphs
    ? await graphs.decode(() => decodeCall(input), currentSignal)
    : decodeCall(input)
  const handler = Reflect.apply(factory, undefined, captures)
  const result = await Reflect.apply(handler, undefined, args)
  return { result, inputs: values }
}

/**
 * Serve compiler-generated factories on the parent transport.
 * The returned function stops listening for calls.
 */
export function expose(tasks: Record<string, Factory>, actors: Record<string, ActorFactory> = {}) {
  const handlers = Object.create(null) as Record<
    string,
    (input: unknown, signal: AbortSignal, transfer: ArrayBuffer[]) => unknown
  >

  for (const [key, factory] of Object.entries(tasks)) {
    if (key.startsWith('actor:') || typeof factory !== 'function') {
      throw new TypeError('Invalid task factory: ' + key)
    }

    handlers[key] = async (input, signal, transfer) => {
      // Only a graph-bearing message needs participant state and asynchronous pin acquisition.
      const graphs =
        input && typeof input === 'object' && 'codec' in input && input.codec === graphCodec
          ? new GraphScope(true, capabilities().blocking)
          : undefined
      currentSignal = signal
      currentTransfers = transfer
      try {
        if (input && typeof input === 'object' && 'batch' in input && Array.isArray(input.batch)) {
          const results = []
          for (const call of input.batch) {
            signal.throwIfAborted()
            results.push(await invoke(factory, call, graphs))
          }
          return packBatchResults(results)
        }
        const { result, inputs } = await invoke(factory, input, graphs)
        return packResult(result, inputs)
      } finally {
        graphs?.release()
        currentSignal = undefined
        currentTransfers = undefined
      }
    }
  }

  for (const [key, factory] of Object.entries(actors)) {
    if (!key || typeof factory?.create !== 'function') throw new TypeError('Invalid actor factory')
    handlers['actor:' + key] = actorHandler(factory)
  }

  return serve(parentTransport(), handlers, { frameAdapter: resultFrame, codec: graphCodec })
}

/**
 * Register tasks and actor classes inside an explicit worker module.
 * Use matching keys in {@link entry}. Actors expose only listed prototype methods.
 * @returns A function that stops listening for new calls.
 *
 * @example
 * ```ts
 * register({ 'add@1': (a: number, b: number) => a + b })
 * ```
 */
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
