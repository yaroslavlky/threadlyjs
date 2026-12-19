import { parentPort, workerData } from 'node:worker_threads'
import {
  allocateBlock,
  freeBlock,
  incrementRoot,
  prototypeLayout,
  readBlock,
  readPlayers,
  readRoot,
  resizeRoot,
  writeBlock,
  type HeapHandle,
} from './shared-heap.ts'
import { randomFrom, type WorkerJob } from './workload.ts'

const port = parentPort!
const job = workerData as WorkerJob
const { buffer, token, action } = job

function awaitGate(gate: SharedArrayBuffer, index = 0): void {
  const state = new Int32Array(gate)
  while (Atomics.load(state, index) === 0) {
    if (Atomics.wait(state, index, 0, 5_000) === 'timed-out')
      throw new Error('Heap worker gate timed out')
  }
}

function main() {
  if (action === 'hold-lock') {
    const words = new Int32Array(buffer, 0, prototypeLayout.PAYLOAD_OFFSET / 4)
    if (Atomics.compareExchange(words, prototypeLayout.LOCK, 0, token) !== 0) {
      throw new Error('Heap lock was already held')
    }
    port.postMessage({ type: 'locked' })
    if (job.gate) {
      awaitGate(job.gate)
      if (Atomics.compareExchange(words, prototypeLayout.LOCK, token, 0) !== token) {
        throw new Error('Heap owner lost its lock')
      }
      Atomics.notify(words, prototypeLayout.LOCK)
      port.postMessage({ type: 'done' })
    } else {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
    }
    return
  }
  if (action === 'increment') {
    port.postMessage({ type: 'started' })
    for (let i = 0; i < job.count; i++) incrementRoot(buffer, token)
    port.postMessage({ type: 'done', root: [...readRoot(buffer, token)] })
    return
  }
  if (action === 'resize') {
    resizeRoot(buffer, job.length, token)
    port.postMessage({ type: 'done', root: [...readRoot(buffer, token)] })
    return
  }
  if (action === 'players') {
    const first = readPlayers(buffer, token)
    port.postMessage({ type: 'started' })
    awaitGate(job.gate)
    port.postMessage({ type: 'observed', length: readPlayers(buffer, token).length })
    awaitGate(job.gate, 1)
    for (let index = 0; index < job.count; index++) {
      const players = readPlayers(buffer, token)
      if (players.some(({ id, score }, index) => id !== index + 1 || score !== -id)) {
        throw new Error('Observed an inconsistent player record')
      }
    }
    port.postMessage({ type: 'done', first, players: readPlayers(buffer, token) })
    return
  }
  if (action === 'read-block') {
    port.postMessage({ type: 'started' })
    awaitGate(job.gate)
    port.postMessage({ type: 'done', bytes: [...readBlock(buffer, job.handle, token)] })
    return
  }

  const random = randomFrom(job.seed)
  const live: Array<{ handle: HeapHandle; marker: number }> = []
  const release = (index: number) => {
    const [block] = live.splice(index, 1)
    if (!block) throw new Error('Missing workload block')
    if (readBlock(buffer, block.handle, token).some((byte) => byte !== block.marker)) {
      throw new Error('Live payload changed during allocation stress')
    }
    freeBlock(buffer, block.handle, token)
  }
  port.postMessage({ type: 'started' })
  if (job.gate) awaitGate(job.gate)
  let allocations = 0
  for (let index = 0; index < job.count; index++) {
    if (live.length && (live.length === 6 || (random() >>> 16) % 3 === 0)) {
      release(random() % live.length)
    } else {
      const bytes = 4 * (1 + (random() % 64))
      const marker = 1 + (random() % 255)
      const handle = allocateBlock(buffer, bytes, token)
      writeBlock(buffer, handle, new Uint8Array(bytes).fill(marker), token)
      live.push({ handle, marker })
      allocations++
    }
  }
  while (live.length) release(0)
  port.postMessage({ type: 'done', allocations })
}

try {
  main()
} catch (error) {
  port.postMessage({
    type: 'error',
    message: error instanceof Error ? error.message : String(error),
  })
}
