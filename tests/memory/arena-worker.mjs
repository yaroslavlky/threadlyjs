import { parentPort, workerData } from 'node:worker_threads'
import { Arena } from '../../packages/memory/src/graph/arena.js'
import { GraphScope, restoreGraph } from '../../packages/memory/src/graph/session.js'
import { shared } from '../../packages/memory/src/shared/shared.js'

const { buffer, token, ref, control, action } = workerData

if (action === 'draft') {
  const scope = new GraphScope(true, true)
  const state = await scope.decode(() => restoreGraph(workerData.descriptor))
  const transfer = (draft) => {
    draft.left--
    draft.right++
  }
  await shared.transaction(state, transfer)
  await shared.transaction(state, (draft) => {
    transfer(draft)
    parentPort.postMessage('staged')
    // The host terminates the worker after both draft edits, before commit.
    Atomics.wait(new Int32Array(control), 0, 0)
  })
} else {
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
}
