import { parentPort } from 'node:worker_threads'
import processFile from './process-file.mjs'

parentPort.on('message', (file) => {
  parentPort.postMessage(processFile(file))
})
