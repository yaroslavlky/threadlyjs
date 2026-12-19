import { parentPort, workerData } from 'node:worker_threads'
import { serve } from '@threadlyjs/scheduler'
import { parentTransport } from '@threadlyjs/runtime'
import { tasks } from './tasks.mjs'

if (workerData?.native) {
  parentPort.on('message', async ({ id, key, input }) => {
    try {
      parentPort.postMessage({ id, value: await tasks[key](input) })
    } catch (error) {
      parentPort.postMessage({ id, error: { name: error.name, message: error.message } })
    }
  })
} else {
  serve(parentTransport(), tasks)
}
