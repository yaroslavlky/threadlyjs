import { setImmediate } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { restoreMutex } from '@threadlyjs/memory'

const lock = restoreMutex(workerData.descriptor)
if (workerData.owner !== undefined) {
  const release = await lock.lock({ owner: workerData.owner })
  parentPort.once('message', release)
  parentPort.postMessage(release.owner)
} else {
  const counter = new Int32Array(workerData.counter)
  for (let index = 0; index < workerData.iterations; index++) {
    const release = await lock.lock()
    try {
      const current = counter[0]
      await setImmediate()
      counter[0] = current + 1
    } finally {
      release()
    }
  }
  parentPort.postMessage('done')
}
