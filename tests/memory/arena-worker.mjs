import { parentPort, workerData } from 'node:worker_threads'
import { Arena } from '../../packages/memory/src/graph/arena.js'

const { buffer, token, ref, control, action } = workerData
const arena = Arena.attach(buffer, token, action === 'read')

if (action === 'read') {
  try {
    parentPort.postMessage(arena.run(false, () => arena.read(ref)[0]))
  } catch (error) {
    parentPort.postMessage(error.name)
  }
} else if (action === 'pin') {
  arena.run(false, () => arena.pin(ref))
  parentPort.postMessage('pinned')
} else {
  arena.run(true, () => {
    arena.replace(ref, Uint8Array.of(42))
    parentPort.postMessage('holding')
    Atomics.wait(new Int32Array(control), 0, 0)
  })
  parentPort.postMessage('committed')
}
