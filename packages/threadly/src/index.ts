import { Scheduler, serve, type PoolOptions, type RunOptions } from '@threadly/core'
import {
  capabilities,
  createTransport,
  parentTransport,
  type WorkerSource,
} from '@threadly/runtime'
import { actorHandler, type Constructor } from './actor.js'
import { decodeCall, pack, packResult, snapshotCaptures, unpackResult } from './codec.js'

export { actor, bindActor, type Remote } from './actor.js'

export { capabilities, type WorkerSource }
export type { PoolOptions, RunOptions }
export {
  atomic,
  shared,
  fixed,
  type Fixed,
  type FixedSchema,
  mutex,
  watch,
  MutexPoisonedError,
  type Shared,
  type Mutex,
} from '@threadly/memory'

type Callable = (...args: never[]) => unknown
type Source = string | (() => Worker)
type Captures = ReturnType<typeof snapshotCaptures>
export interface Entry<F extends Callable | Constructor> {
  readonly source: WorkerSource
  readonly key: string
  readonly signature?: F
}
export type Task<F extends Callable> = (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>

export function entry<F extends Callable | Constructor>(
  source: WorkerSource,
  key: string,
): Entry<F> {
  if (!(source instanceof URL || typeof source === 'function') || typeof key !== 'string' || !key)
    throw new TypeError('Expected a worker URL or factory and task name')
  return Object.freeze({ source, key })
}

export function pool(options: PoolOptions = {}) {
  const scheduler = new Scheduler<Source>(
    (source) => createTransport(typeof source === 'string' ? new URL(source) : source),
    capabilities().parallelism,
    options,
  )
  return {
    async run<F extends Callable>(
      task: Entry<F>,
      args: Parameters<F>,
      options?: RunOptions,
    ): Promise<Awaited<ReturnType<F>>> {
      const { source, key } = task
      const captures: Captures = bound.get(task) ?? []
      const input = { count: captures.length, values: [...captures, ...pack(args)] }
      const result = await scheduler.run(
        typeof source === 'function' ? source : source.href,
        key,
        input,
        options,
      )
      return unpackResult(result, input.values) as Awaited<ReturnType<F>>
    },
    close: (timeoutMs?: number) => scheduler.close(timeoutMs),
  }
}

export type Pool = ReturnType<typeof pool>
let defaults: Pool | undefined
let defaultClosing: Promise<void> | undefined
const bound = new WeakMap<object, Captures>()

export function shutdown(): Promise<void> {
  if (!defaults) return Promise.resolve()
  defaultClosing ??= defaults.close().finally(() => {
    defaults = undefined
    defaultClosing = undefined
  })
  return defaultClosing
}

export function thread<F extends Callable>(task: Entry<F> | F): Task<F> {
  if (typeof task === 'function')
    throw new TypeError(
      'Inline thread() requires the Threadly compiler. Use entry() for a registered worker module.',
    )
  return (...args) => (defaults ??= pool()).run(task, args)
}

// Build-time contract used by generated host modules.
export function bindTask(source: WorkerSource, key: string, values: unknown[]) {
  const task = entry<(...args: unknown[]) => unknown>(source, key)
  bound.set(task, snapshotCaptures(values))
  return thread(task)
}

type Factory = (...captures: never[]) => Callable
export function expose(
  tasks: Record<string, Factory>,
  actors: Record<string, (...captures: never[]) => Constructor> = {},
) {
  const handlers = Object.create(null) as Record<string, (input: unknown) => unknown>
  for (const [key, factory] of Object.entries(tasks)) {
    if (key.startsWith('actor:') || typeof factory !== 'function')
      throw new TypeError('Invalid task factory: ' + key)
    handlers[key] = async (input) => {
      const { captures, args } = decodeCall(input)
      const handler = Reflect.apply(factory, undefined, captures)
      return packResult(await Reflect.apply(handler, undefined, args), [...captures, ...args])
    }
  }
  for (const [key, factory] of Object.entries(actors)) {
    if (!key || typeof factory !== 'function') throw new TypeError('Invalid actor factory')
    handlers['actor:' + key] = actorHandler(factory)
  }
  return serve(parentTransport(), handlers)
}

export function register(
  tasks: Record<string, Callable>,
  actors: Record<string, Constructor> = {},
) {
  return expose(
    Object.fromEntries(
      Object.entries(tasks).map(([key, handler]) => {
        if (typeof handler !== 'function') throw new TypeError('Invalid registered task: ' + key)
        return [key, () => handler]
      }),
    ),
    Object.fromEntries(Object.entries(actors).map(([key, ctor]) => [key, () => ctor])),
  )
}
export * from './concurrency.js'
