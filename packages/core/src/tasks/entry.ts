import type { WorkerSource } from '@threadlyjs/runtime'
import type { Constructor } from '../actors/handler.js'
import type { snapshotCaptures } from '../worker/codec.js'

export type Callable = (...args: never[]) => unknown

/** A typed reference to a task or actor registered in a worker module. */
export interface Entry<F extends Callable | Constructor> {
  /** Worker module URL or browser worker factory. */
  readonly source: WorkerSource
  /** Registry key shared with the worker. */
  readonly key: string
  /** Carries the callable or constructor type during type checking. Omitted at runtime. */
  readonly signature?: F
}

/** Host resource attached to a single task submission or batch. */
export interface TaskScope {
  /** Cloneable value appended to the task captures. */
  readonly handle: unknown
  /** Release the resource synchronously. The host does not await a returned promise. */
  dispose(): void
}

type TaskBinding = {
  captures: ReturnType<typeof snapshotCaptures>
  acquire: (() => TaskScope) | undefined
}

// Keep the host factory out of both the entry and the cloned worker payload.
export const taskBindings = new WeakMap<Entry<Callable>, TaskBinding>()

/**
 * Reference an explicitly registered handler without running the compiler.
 * Use a new key when the handler contract changes. The worker starts on first use.
 *
 * @example
 * ```ts
 * const add = entry<(a: number, b: number) => number>(
 *   new URL('./worker.mjs', import.meta.url), 'add@1',
 * )
 * ```
 * @see {@link register}
 */
export function entry<F extends Callable | Constructor>(
  source: WorkerSource,
  key: string,
): Entry<F> {
  if (!(source instanceof URL || typeof source === 'function') || typeof key !== 'string' || !key) {
    throw new TypeError('Expected a worker URL or factory and task name')
  }

  return Object.freeze({ source, key })
}
