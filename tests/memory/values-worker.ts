import { parentPort, workerData } from 'node:worker_threads'
import { Arena, type Ref } from '../../packages/memory/src/graph/arena.js'
import { valuesContext } from './values-context.js'

const {
  buffer,
  token,
  root,
  gate,
}: {
  buffer: SharedArrayBuffer
  token: number
  root: Ref
  gate: Int32Array<SharedArrayBuffer>
} = workerData
const ctx = valuesContext(Arena.attach(buffer, token))
interface Node {
  count: number
  label: string
}
const state = ctx.run(false, () => ctx.wrap(root)) as {
  self: object
  first: Node
  alias: Node
  sparse: { push(value: unknown): number }
  secondView: Uint8Array
}
state.first.count = -0
state.first.label = 'Ж\ud800'.repeat(100)
state.sparse.push(state.first)
state.secondView[2] = 171
const result = { cycle: state.self === state, alias: state.first === state.alias }
ctx.run(false, () => {
  parentPort?.postMessage(result)
  if (Atomics.wait(gate, 0, 0, 4_000) === 'timed-out') throw new Error('Value test gate timed out')
})
