import { once } from 'node:events'
import { Worker } from 'node:worker_threads'

const workers = Array.from(
  { length: 4 },
  () => new Worker(new URL('./native-worker.mjs', import.meta.url)),
)

export async function build(files) {
  const results = new Array(files.length)
  let next = 0

  await Promise.all(
    workers.map(async (worker) => {
      while (next < files.length) {
        const index = next++
        worker.postMessage(files[index])
        const [result] = await once(worker, 'message')
        results[index] = result
      }
    }),
  )

  return results
}

export async function close() {
  await Promise.all(workers.map((worker) => worker.terminate()))
}
