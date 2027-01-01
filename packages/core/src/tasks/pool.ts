import { taskFrame } from '../worker/frames.js'
import { Scheduler, type PoolOptions, type PoolStats, type RunOptions } from '@threadlyjs/scheduler'
import { capabilities, cloneMessage, createTransport } from '@threadlyjs/runtime'
import { graphJob } from './graphs.js'
import {
  requiredCodec,
  pack,
  prepareCaptures,
  unpackResult,
  unpackBatchResults,
} from '../worker/codec.js'
import { taskBindings, type Callable, type Entry, type TaskScope } from './entry.js'
import type { Task } from './thread.js'

type PoolSource = string | (() => Worker)

/** A bounded group of reusable workers owned by the caller. */
export type Pool = {
  /**
   * Submit an entry or a task returned by thread(). The result rejects on failure,
   * cancellation or a full queue. Set `isolation: 'dedicated'` to use a fresh worker.
   * Ordinary transfers detach at submission, even when queued. If the payload
   * contains a shared graph or a nested shared handle, data is still snapshotted
   * at submission but originals detach only immediately before posting to a
   * compatible worker. Cancellation or a failed post cannot undo detachment.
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

function inputsFor(captures?: ReturnType<typeof pack>, scope?: TaskScope) {
  const values = captures?.length ? prepareCaptures(captures) : []
  if (scope) values.push(...pack([scope.handle]))
  return values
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
    { frameAdapter: taskFrame, clone: cloneMessage },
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
        const inputs = inputsFor(binding?.captures, scope)
        const count = inputs.length
        const values = count ? [...inputs, ...pack(args)] : pack(args)
        const codec = requiredCodec(values)
        const graph = codec && graphJob(values, (result) => unpackResult(result, values))
        const input = codec ? { count, values, codec } : { count, values }
        const result = await scheduler.run(source, key, input, options, graph?.lease, codec)
        return (graph ? graph.value() : unpackResult(result, values)) as Awaited<ReturnType<F>>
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
        const inputs = inputsFor(binding?.captures, scope)
        // Encode all tuples together so aliases crossing the call boundary survive.
        const packed = pack(calls.flatMap((args) => [...args]))
        let cursor = 0
        const batch = calls.map((args) => {
          const values = [...inputs, ...packed.slice(cursor, cursor + args.length)]
          cursor += args.length
          return { count: inputs.length, values }
        })
        function decode(results: unknown) {
          return unpackBatchResults(
            results,
            batch.map((call) => call.values),
          ) as Awaited<ReturnType<F>>[]
        }
        const values = [...inputs, ...packed]
        const codec = requiredCodec(values)
        const graph = codec && graphJob(values, decode)
        const results = await scheduler.run(
          source,
          key,
          codec ? { batch, codec } : { batch },
          options,
          graph?.lease,
          codec,
        )
        return graph ? graph.value() : decode(results)
      } finally {
        scope?.dispose()
      }
    },

    stats: () => scheduler.stats(),
    close: (timeoutMs?: number) => scheduler.close(timeoutMs),
  }
}
