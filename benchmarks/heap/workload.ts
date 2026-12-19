import type { HeapHandle } from './shared-heap.js'

export function randomFrom(seed: number): () => number {
  let state = seed
  return () => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0)
}

export type WorkerJob = { buffer: SharedArrayBuffer; token: number } & (
  | { action: 'hold-lock'; gate?: SharedArrayBuffer }
  | { action: 'increment'; count: number }
  | { action: 'resize'; length: number }
  | { action: 'allocate'; count: number; seed: number; gate?: SharedArrayBuffer }
  | { action: 'players'; count: number; gate: SharedArrayBuffer }
  | { action: 'read-block'; handle: HeapHandle; gate: SharedArrayBuffer }
)
