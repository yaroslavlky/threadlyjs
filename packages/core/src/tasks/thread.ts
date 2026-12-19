import type { WorkerSource } from '@threadlyjs/runtime'
import { snapshotCaptures } from '../worker/codec.js'
import { entry, taskCaptures, type Callable, type Entry } from './entry.js'
import { pool, type Pool } from './pool.js'

/** A worker call with the original parameter list and a promise for the resolved result. */
export type Task<F extends Callable> = (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>

let defaultPool: Pool | undefined
let defaultPoolClosing: Promise<void> | undefined

/**
 * Bind a task to the default pool. Inline functions require the Threadly compiler.
 * Use {@link entry} for a registered task. Arguments are cloned on submission.
 * Pass shared handles directly to preserve shared storage.
 *
 * @example
 * ```ts
 * const square = thread((n: number) => n * n)
 * try {
 *   await square(6)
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

  return (...args) => {
    defaultPool ??= pool()
    return defaultPool.run(task, args)
  }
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

/** Generated host modules snapshot captures once when binding an inline task. */
export function bindTask(source: WorkerSource, key: string, values: unknown[]) {
  const task = entry<(...args: unknown[]) => unknown>(source, key)
  taskCaptures.set(task, snapshotCaptures(values))
  return thread(task)
}
