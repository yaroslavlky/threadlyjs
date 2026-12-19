import { Scheduler, type PoolOptions, type RunOptions } from '@threadlyjs/scheduler'
import { capabilities, createTransport } from '@threadlyjs/runtime'
import { pack, unpackResult } from '../worker/codec.js'
import { taskCaptures, type Callable, type Entry } from './entry.js'

type PoolSource = string | (() => Worker)

/** A bounded group of reusable workers owned by the caller. */
export type Pool = {
  /**
   * Submit a registered task. The result rejects on failure, cancellation or a full queue.
   * Transferable buffers move at submission, including when the task has to wait.
   */
  run<F extends Callable>(
    task: Entry<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>

  /**
   * Stop accepting work and drain queued calls. Remaining calls are cancelled
   * after timeoutMs (default 5,000 ms). Repeated calls share one promise.
   */
  close: (timeoutMs?: number) => Promise<void>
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
      task: Entry<F>,
      args: Parameters<F>,
      options?: RunOptions,
    ): Promise<Awaited<ReturnType<F>>> {
      const { source, key } = task
      const captures = taskCaptures.get(task) ?? []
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
