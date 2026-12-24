import { Arena } from './arena.js'
import { GraphContext, asView, views } from './session.js'
import type { Shared, SharedHandle, SharedOptions, SharedRoot } from './types.js'
import { importPreparedGraph, prepareGraph, snapshotGraph } from './values.js'
import { observeVersion } from '../synchronization/watch.js'

/** Import a graph of data into a bounded shared arena. Concurrent access can throw BusyError.
 * Only explicitly shared nodes are live. Plain JS data is copied on insertion.
 * @example
 * ```ts
 * const state = shared({ samples: [0.25], label: 'ready' })
 * try { state.samples.push(0.5) } finally { await shared.close(state) }
 * ```
 * @experimental
 */
export function graph<T extends object>(
  initial: T,
  { capacity = 1024 * 1024 }: SharedOptions = {},
): Shared<T> & SharedRoot {
  const context = new GraphContext(Arena.create(capacity), true)
  const prepared = prepareGraph(context.lookup, initial)
  return context.run(true, () => {
    const ref = importPreparedGraph(context, prepared)
    context.root = ref
    return context.wrap(ref) as Shared<T> & SharedRoot
  })
}

/** Materialize a consistent private copy of a shared graph, preserving aliases and cycles. @experimental */
export function snapshot<T extends object>(value: SharedHandle<T>): T {
  const { context, ref } = asView(value)
  return context.run(false, () => snapshotGraph(context, ref)) as T
}

/** Collect unreachable nodes synchronously. Run on a worker for large graphs. @experimental */
export function collect(value: SharedHandle): void {
  asView(value).context.collect()
}

/** Revoke all local views. Close actors and wait for pending jobs before closing their root.
 * Rejects while another participant still holds a lease.
 * @experimental
 */
export async function close(value: SharedRoot): Promise<void> {
  const view = views.get(value)
  if (!view || view.context.root !== view.ref) {
    throw new TypeError('Only the graph owner can close its root')
  }
  const { context } = view
  if (context.closed) return
  context.check()
  if (context.outstanding) throw new Error('Shared graph is still in use')
  context.revoke()
  context.arena.retire(context.arena.token)
}

export function observeGraph(value: object, changed: (version: number) => void) {
  const { context } = asView(value)
  const { buffer, changeIndex } = context.arena
  return context.subscribe(observeVersion(new Int32Array(buffer), changeIndex, changed))
}
