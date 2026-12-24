import { parentPort } from 'node:worker_threads'

// Original version-1 ready message and single-value echo response.
parentPort.postMessage({ version: 1, type: 'ready', keys: ['echo'], pipeline: true })
parentPort.on('message', ({ id, input }) => {
  parentPort.postMessage({ version: 1, type: 'result', id, value: input.values })
})
