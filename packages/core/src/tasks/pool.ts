import { Scheduler, type PoolOptions, type PoolStats, type RunOptions } from '@threadlyjs/scheduler'
import { capabilities, createTransport } from '@threadlyjs/runtime'
import { pack, unpackResult } from '../worker/codec.js'
import { taskCaptures, type Callable, type Entry } from './entry.js'
import type { Task } from './thread.js'

type PoolSource = string | (() => Worker)

/** A bounded group of reusable workers owned by the caller. */
export type Pool = {
  /**
   * Submit an entry or a task returned by thread(). The result rejects on failure,
   * cancellation or a full queue.
   * Transferable buffers move at submission, including when the task has to wait.
   */
  run<F extends Callable>(
    task: Entry<F> | Task<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>

  /**
   * Submit argument tuples in one message. One worker runs them in order and
   * returns one array. Inputs, captures and results can alias across the batch.
   * Cancellation, deadlines, ownership and errors apply to the entire job.
   * The first error stops the batch without rolling back earlier effects.
   */
  batch<F extends Callable>(
    task: Entry<F> | Task<F>,
    calls: readonly Parameters<F>[],
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>[]>

  /** Snapshot of worker and queue occupancy at the time of the call. */
  stats(): PoolStats

  /**
   * Stop accepting work and drain queued calls. Remaining calls are cancelled
   * after timeoutMs (default 5,000 ms). Repeated calls share one promise.
   */
  close: (timeoutMs?: number) => Promise<void>
}

function resolveTask<F extends Callable>(task: Entry<F> | Task<F>) {
  const registration = typeof task === 'function' ? task.entry : task
  if (!registration) throw new TypeError('Expected an entry() or thread() task')
  const { source, key } = registration
  const captures = taskCaptures.get(registration) ?? []
  return {
    source: typeof source === 'function' ? source : source.href,
    key,
    encode: (args: Parameters<F>) => ({
      count: captures.length,
      values: [...captures, ...pack(args)],
    }),
  }
}

/**
 * Create an independent pool. Close it when its owning scope ends.
 * @param options - Concurrency, queue capacity and idle lifetime.
 *
 * @example
 * ```ts
 * const source = new URL('./worker.mjs', import.meta.url)
 * const add = entry<(a: number, b: number) => number>(source, 'add@1')
 * const workers = pool({ size: 2, maxQueue: 8 })
 * try {
 *   await workers.run(add, [3, 4], { timeoutMs: 500 })
 * } finally {
 *   await workers.close()
 * }
 * ```
 */
export function pool(options: PoolOptions = {}): Pool {
  const scheduler = new Scheduler<PoolSource>(
    (source) => createTransport(typeof source === 'string' ? new URL(source) : source),
    capabilities().parallelism,
    options,
  )

  return {
    async run<F extends Callable>(
      task: Entry<F> | Task<F>,
      args: Parameters<F>,
      options?: RunOptions,
    ): Promise<Awaited<ReturnType<F>>> {
      const { source, key, encode } = resolveTask(task)
      const input = encode(args)
      const result = await scheduler.run(source, key, input, options)
      return unpackResult(result, input.values) as Awaited<ReturnType<F>>
    },

    async batch<F extends Callable>(
      task: Entry<F> | Task<F>,
      calls: readonly Parameters<F>[],
      options?: RunOptions,
    ): Promise<Awaited<ReturnType<F>>[]> {
      const { source, key, encode } = resolveTask(task)
      const batch = calls.map(encode)
      const results = await scheduler.run(source, key, { batch }, options)
      if (!Array.isArray(results) || results.length !== batch.length) {
        throw new TypeError('Invalid batch response')
      }
      return batch.map(
        (call, index) => unpackResult(results[index], call.values) as Awaited<ReturnType<F>>,
      )
    },

    stats: () => scheduler.stats(),
    close: (timeoutMs?: number) => scheduler.close(timeoutMs),
  }
}
