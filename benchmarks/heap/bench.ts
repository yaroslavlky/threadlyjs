import { performance } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import { compareLifetimes } from './lifetime.ts'
import {
  createHeap,
  allocateBlock,
  freeBlock,
  metrics,
  type HeapHandle,
  type HeapStrategy,
} from './shared-heap.ts'
import type { WorkerJob } from './workload.ts'

function runTrace(strategy: HeapStrategy) {
  const buffer = createHeap(4096, strategy)
  const handles: HeapHandle[] = []
  const start = performance.now()
  for (const size of [1000, 1000, 1000, 1000]) handles.push(allocateBlock(buffer, size))
  freeBlock(buffer, handles[0]!)
  freeBlock(buffer, handles[1]!)
  let largeRequest = 'allocated'
  try {
    handles.push(allocateBlock(buffer, 1800))
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    largeRequest = 'out of memory'
  }
  const elapsedMs = performance.now() - start
  return { ...metrics(buffer), largeRequest, elapsedMs: Number(elapsedMs.toFixed(3)) }
}

for (const strategy of ['arena', 'free-list'] as const) {
  process.stdout.write(`${JSON.stringify(runTrace(strategy))}\n`)
}

const buffer = createHeap(32_768, 'free-list')
const seed = 0x746872
const operations = 1_000
const gate = new SharedArrayBuffer(4)
const workers = Array.from({ length: 4 }, (_, index) => {
  const workerData: WorkerJob = {
    buffer,
    token: index + 2,
    action: 'allocate',
    count: operations,
    seed: seed + index,
    gate,
  }
  return new Worker(new URL('./worker.ts', import.meta.url), { workerData })
})
const start = performance.now()
let allocations = 0
try {
  const ready: Promise<void>[] = []
  const done: Promise<void>[] = []
  for (const worker of workers) {
    const started = Promise.withResolvers<void>()
    ready.push(started.promise)
    done.push(
      new Promise((resolve, reject) => {
        worker.on(
          'message',
          (message: { type: string; allocations?: number; message?: string }) => {
            if (message.type === 'started') started.resolve()
            else if (message.type === 'done') {
              allocations += message.allocations ?? 0
              resolve()
            } else reject(new Error(message.message))
          },
        )
        const fail = (error: Error) => {
          started.reject(error)
          reject(error)
        }
        worker.on('error', fail)
        worker.on('exit', (code) => {
          if (code !== 0) fail(new Error(`Heap benchmark worker exited with code ${code}`))
        })
      }),
    )
  }
  const states = new Int32Array(gate)
  const run = Promise.all(ready).then(() => {
    Atomics.store(states, 0, 1)
    Atomics.notify(states, 0)
  })
  await Promise.all([run, ...done])
  process.stdout.write(
    `${JSON.stringify({
      seed,
      workers: workers.length,
      operationsPerWorker: operations,
      allocations,
      elapsedMs: Number((performance.now() - start).toFixed(3)),
      ...metrics(buffer),
    })}\n`,
  )
} finally {
  await Promise.all(workers.map((worker) => worker.terminate()))
}

const graph = new Map([
  ['root', ['child']],
  ['child', []],
  ['queued', []],
  ['a', ['b']],
  ['b', ['a']],
])
process.stdout.write(
  `${JSON.stringify({
    lifetime: compareLifetimes(graph, ['root'], ['queued'], 2, [
      { epoch: 1, exitConfirmed: false },
    ]),
  })}\n`,
)
