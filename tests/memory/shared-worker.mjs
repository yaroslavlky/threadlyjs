import { parentPort, workerData } from 'node:worker_threads'
import { atomic, createRestorer } from '@threadlyjs/memory'

const { mode, copies, gate, workers, iterations, seed, value } = workerData
const restore = createRestorer()
const state = restore(copies[0])
const alias = restore(copies[1])
const barrier = new Int32Array(gate)
const saved = state.count

if (Atomics.add(barrier, 0, 1) + 1 === workers) {
  Atomics.notify(barrier, 0)
} else {
  let arrived = Atomics.load(barrier, 0)
  while (arrived < workers) {
    if (Atomics.wait(barrier, 0, arrived, 3_000) === 'timed-out') {
      throw new Error('Memory worker barrier timed out')
    }
    arrived = Atomics.load(barrier, 0)
  }
}

if (mode === 'increment') {
  const previous = []
  let random = seed
  for (let index = 0; index < iterations; index++) {
    random = (Math.imul(random, 1_664_525) + 1_013_904_223) >>> 0
    previous.push(atomic.add(random & 0x80000000 ? alias : state, 'count', 1))
  }
  parentPort.postMessage({ alias: alias === state, previous })
} else if (mode === 'lost') {
  state.count = saved + 1
  parentPort.postMessage(saved)
} else if (mode === 'produce') {
  state.count = value
  state.done = true
  parentPort.postMessage(state.done)
} else {
  const { buffer, byteOffset, byteLength } = copies[0]
  const words = new Int32Array(buffer, byteOffset, byteLength / Int32Array.BYTES_PER_ELEMENT)
  // Raw waiters opt in before sampling the version, just like watch().
  Atomics.store(words, 3, 1)
  while (!state.done) {
    const version = Atomics.load(words, 2)
    if (!state.done && Atomics.wait(words, 2, version, 3_000) === 'timed-out') {
      throw new Error('Memory publication timed out')
    }
  }
  parentPort.postMessage(state.count)
}
