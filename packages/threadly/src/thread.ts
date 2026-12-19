import { Scheduler, type PoolOptions, type RunOptions } from '@threadly/core'
import { capabilities, createTransport, type WorkerSource } from '@threadly/runtime'
import type { Constructor } from './actor.js'
import { pack, snapshotCaptures, unpackResult } from './codec.js'

export type Callable = (...args: never[]) => unknown
type PoolSource = string | (() => Worker)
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
  if (!(source instanceof URL || typeof source === 'function') || typeof key !== 'string' || !key) {
    throw new TypeError('Expected a worker URL or factory and task name')
  }

  return Object.freeze({ source, key })
}

export function pool(options: PoolOptions = {}) {
  const scheduler = new Scheduler<PoolSource>(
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
      const captures: Captures = taskCaptures.get(task) ?? []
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

let defaultPool: Pool | undefined
let defaultPoolClosing: Promise<void> | undefined
const taskCaptures = new WeakMap<object, Captures>()

export function shutdown(): Promise<void> {
  if (!defaultPool) return Promise.resolve()

  defaultPoolClosing ??= defaultPool.close().finally(() => {
    defaultPool = undefined
    defaultPoolClosing = undefined
  })

  return defaultPoolClosing
}

export function thread<F extends Callable>(task: Entry<F> | F): Task<F> {
  if (typeof task === 'function') {
    throw new TypeError(
      'Inline thread() requires the Threadly compiler. Use entry() for a registered worker module.',
    )
  }

  return (...args) => {
    defaultPool ??= pool()
    return defaultPool.run(task, args)
  }
}

/** Generated host modules snapshot captures once when binding an inline task. */
export function bindTask(source: WorkerSource, key: string, values: unknown[]) {
  const task = entry<(...args: unknown[]) => unknown>(source, key)
  taskCaptures.set(task, snapshotCaptures(values))
  return thread(task)
}
