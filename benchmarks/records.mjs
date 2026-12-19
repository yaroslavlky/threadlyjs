import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { atomic, shared, watch } from '@threadlyjs/memory'
import console from 'node:console'

const iterations = 500_000
function profile(name, run) {
  const samples = []
  for (let trial = 0; trial < 8; trial++) {
    const start = performance.now()
    const result = run()
    const elapsed = performance.now() - start
    assert.equal(result, iterations)
    if (trial) samples.push(elapsed)
  }
  samples.sort((a, b) => a - b)
  console.log(JSON.stringify({ name, iterations, medianMs: samples[3], samples }))
}

for (const notify of [false, true]) {
  profile(notify ? 'raw + version + notify' : 'raw + version', () => {
    const words = new Int32Array(new SharedArrayBuffer(8))
    for (let i = 0; i < iterations; i++) {
      Atomics.add(words, 0, 1)
      Atomics.add(words, 1, 1)
      if (notify) Atomics.notify(words, 1)
    }
    return words[0]
  })
}
for (const observe of [false, true]) {
  profile(observe ? 'observed record' : 'unobserved record', () => {
    const state = shared({ count: 0 })
    const stop = observe ? watch(state, () => {}) : undefined
    try {
      for (let i = 0; i < iterations; i++) atomic.add(state, 'count', 1)
      return state.count
    } finally {
      stop?.()
    }
  })
}
