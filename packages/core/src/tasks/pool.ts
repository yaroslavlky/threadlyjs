import { Scheduler, type PoolOptions, type PoolStats, type RunOptions } from '@threadlyjs/scheduler'
import { capabilities, createTransport } from '@threadlyjs/runtime'
import { pack, unpackResult } from '../worker/codec.js'
import { taskBindings, type Callable, type Entry, type TaskScope } from './entry.js'
import type { Task } from './thread.js'

type PoolSource = string | (() => Worker)

/** A bounded group of reusable workers owned by the caller. */
export type Pool = {
  /**
   * Submit an entry or a task returned by thread(). The result rejects on failure,
   * cancellation or a full queue. Set `isolation: 'dedicated'` to use a fresh worker.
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
   * With `isolation: 'dedicated'` one fresh worker serves the whole batch.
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

  return {
    source: typeof source === 'function' ? source : source.href,
    key,
    binding: taskBindings.get(registration),
  }
}

function createEncoder(captures: ReturnType<typeof pack> = [], scope?: TaskScope) {
  const inputs = scope ? [...captures, ...pack([scope.handle])] : captures

  return (args: readonly unknown[]) => ({
    count: inputs.length,
    values: [...inputs, ...pack(args)],
  })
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
      const { source, key, binding } = resolveTask(task)
      const scope = binding?.acquire?.()

      try {
        const encode = createEncoder(binding?.captures, scope)
        const input = encode(args)
        const result = await scheduler.run(source, key, input, options)

        return unpackResult(result, input.values) as Awaited<ReturnType<F>>
      } finally {
        scope?.dispose()
      }
    },

    async batch<F extends Callable>(
      task: Entry<F> | Task<F>,
      calls: readonly Parameters<F>[],
      options?: RunOptions,
    ): Promise<Awaited<ReturnType<F>>[]> {
      const { source, key, binding } = resolveTask(task)
      const scope = binding?.acquire?.()

      try {
        const encode = createEncoder(binding?.captures, scope)
        const batch = calls.map(encode)
        const results = await scheduler.run(source, key, { batch }, options)

        if (!Array.isArray(results) || results.length !== batch.length) {
          throw new TypeError('Invalid batch response')
        }

        return batch.map(
          (call, index) => unpackResult(results[index], call.values) as Awaited<ReturnType<F>>,
        )
      } finally {
        scope?.dispose()
      }
    },

    stats: () => scheduler.stats(),
    close: (timeoutMs?: number) => scheduler.close(timeoutMs),
  }
}
