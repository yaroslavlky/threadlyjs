import type { WorkerSource } from '@threadlyjs/runtime'
import type { RunOptions } from '@threadlyjs/scheduler'
import { snapshotCaptures } from '../worker/codec.js'
import { entry, taskBindings, type Callable, type Entry, type TaskScope } from './entry.js'
import { pool, type Pool } from './pool.js'

/** A worker function bound to its entry and the captures taken at definition time. */
export interface Task<F extends Callable> {
  /** Call the task on the default pool. */
  (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>>
  /**
   * Submit to the default pool with the same options and ownership rules as
   * {@link Pool.run}, including deferred detachment when the payload needs a codec.
   */
  run(args: Parameters<F>, options?: RunOptions): Promise<Awaited<ReturnType<F>>>
  /** The underlying worker registration. Pass the task itself to an explicit pool. */
  readonly entry: Entry<F>
}

let defaultPool: Pool | undefined
let defaultPoolClosing: Promise<void> | undefined

/**
 * Create a task that uses the default pool when called directly.
 * Pass it to Pool.run to choose a different pool for a single call.
 * Inline callbacks and top-level functions from the same module require the Threadly compiler.
 * Use {@link entry} for a registered task. Arguments are cloned on submission.
 * Pass shared handles directly to preserve shared storage.
 *
 * @example
 * ```ts
 * const square = thread((n: number) => n * n)
 * try {
 *   await square.run([6], { timeoutMs: 2000 })
 * } finally {
 *   await shutdown()
 * }
 * ```
 */
export function thread<F extends Callable>(task: Entry<F> | F): Task<F> {
  if (typeof task === 'function') {
    throw new TypeError(
      'Inline thread() requires the Threadly compiler. Use entry() for a registered worker module.',
    )
  }

  const run = (args: Parameters<F>, options?: RunOptions) => {
    defaultPool ??= pool()
    return defaultPool.run(task, args, options)
  }

  return Object.assign((...args: Parameters<F>) => run(args), { run, entry: task })
}

/**
 * Drain and close the default pool. A subsequent call can create a new pool.
 * Explicit pools and actors have independent lifetimes.
 */
export function shutdown(): Promise<void> {
  if (!defaultPool) return Promise.resolve()

  defaultPoolClosing ??= defaultPool.close().finally(() => {
    defaultPool = undefined
    defaultPoolClosing = undefined
  })

  return defaultPoolClosing
}

/**
 * Generated host modules snapshot captures once when binding an inline task.
 * The optional factory runs once per submission, including a whole batch.
 * Its handle follows the captured values. The host disposes the scope before
 * the submission settles, including on failure, cancellation or timeout.
 */
export function bindTask(
  source: WorkerSource,
  key: string,
  values: unknown[],
  acquire?: () => TaskScope,
) {
  const task = entry<(...args: unknown[]) => unknown>(source, key)
  taskBindings.set(task, { captures: snapshotCaptures(values), acquire })

  return thread(task)
}
