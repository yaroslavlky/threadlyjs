import { graph, snapshot, collect, close, observeGraph } from '../graph/graph.js'
import { transaction } from '../graph/transaction.js'
import { views } from '../graph/session.js'
import type { SharedHandle } from '../graph/types.js'
import { describeJson, json, type SharedJson } from '../json/json.js'
import { fixedVersionWords } from '../fixed/fixed.js'
import type { FixedBrand } from '../fixed/schema.js'
import { versionIndex } from '../layout.js'
import { observeVersion } from '../synchronization/watch.js'

/**
 * Copy data into a bounded shared graph. Passing the result to workers preserves identity.
 * Direct access can throw BusyError. Close the root after all tasks and actors have finished.
 * @example
 * ```ts
 * const state = shared({ count: 0, items: [1] })
 * try { state.items.push(2) } finally { await shared.close(state) }
 * ```
 */
export const shared = Object.assign(graph, { snapshot, transaction, collect, close, json })

/** Subscribe to coalesced version changes. Call the returned function to unsubscribe. */
export function watch(
  state: FixedBrand | SharedJson<unknown> | SharedHandle,
  changed: (version: number) => void,
): () => void {
  if (views.has(state)) return observeGraph(state, changed)
  if (describeJson(state)) return (state as SharedJson<unknown>).watch(changed)
  const words = fixedVersionWords(state)
  if (!words) throw new TypeError('Expected shared data or a fixed record')
  return observeVersion(words, versionIndex, changed)
}
