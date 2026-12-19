import { parentPort, workerData } from 'node:worker_threads'
import { restoreFixed } from '@threadlyjs/memory'

const { descriptor, writing, gate, samples, values } = workerData
const state = restoreFixed(descriptor)
const barrier = new Int32Array(gate)

if (writing) {
  state.text = values[0]
  Atomics.store(barrier, 0, 1)
  Atomics.notify(barrier, 0)
  if (Atomics.wait(barrier, 1, 0, 3_000) === 'timed-out') throw new Error('Reader did not start')
  for (let index = 0; index < samples; index++) {
    state.text = values[index % values.length]
  }
  state.entries.get(1).weight = -0
  state.entries.get(1).sequence = -123n
  Atomics.store(barrier, 0, 2)
  Atomics.notify(barrier, 0)
  parentPort.postMessage('done')
} else {
  if (Atomics.wait(barrier, 0, 0, 3_000) === 'timed-out') throw new Error('Writer did not start')
  let valid = 0
  const check = () => {
    let text
    try {
      text = state.text
    } catch (error) {
      if (error.message !== 'UTF-8 field changed during consecutive reads') throw error
      return
    }
    if (!values.includes(text)) throw new Error('Observed an unpublished string')
    valid++
  }
  check()
  Atomics.store(barrier, 1, 1)
  Atomics.notify(barrier, 1)
  for (let index = 0; index < samples; index++) check()
  if (Atomics.wait(barrier, 0, 1, 3_000) === 'timed-out') throw new Error('Writer did not finish')
  check()
  const { sequence, weight } = state.entries.get(1)
  parentPort.postMessage({ valid, sequence, weight })
}
