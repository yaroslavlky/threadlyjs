import { entry, pool, shared } from '@threadlyjs/core'

const state = shared({ count: 0, items: [1, 2], metadata: { status: 'running' } })
const workers = pool({ size: 1, sharedFrames: true })
const source = new URL('../core/graph-worker.mjs', import.meta.url)
try {
  const edit = entry(source, 'edit')
  const args = { state, alias: new Map([['again', state]]), bytes: new Uint8Array([5]) }
  const result = await workers.run(edit, [args])
  if (state.count !== 1 || result.node !== state.metadata || state.items[2] !== 5) {
    throw new Error('Mixed graph identity or publication failed')
  }
  await workers.run(entry(source, 'commit'), [state])
  if (state.metadata.status !== 'committed') throw new Error('Worker transaction failed')
  const bytes = new Uint8Array(64 * 1024)
  const output = await workers.run(entry(source, 'bump'), [bytes])
  if (output[0] !== 1 || bytes[0] !== 0 || !(output.buffer instanceof ArrayBuffer)) {
    throw new Error('A binary argument escaped its value boundary')
  }
  console.log('graph and private binary roundtrip passed')
} finally {
  await workers.close()
  await shared.close(state)
}
