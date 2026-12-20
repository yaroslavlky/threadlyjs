import { serve } from '@threadlyjs/scheduler'
import { parentTransport } from '@threadlyjs/runtime'
import { threadId } from 'node:worker_threads'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

serve(parentTransport(), {
  echo: (value) => value,
  id: () => threadId,
  wait: (ms) => delay(ms, threadId),
  crashAfterWrite(buffer) {
    const state = new Int32Array(buffer)
    Atomics.add(state, 0, 1)
    Atomics.wait(state, 1, 0, 5000)
    process.exit(1)
  },
  increment(buffer) {
    return Atomics.add(new Int32Array(buffer), 0, 1)
  },
  crash: (buffer) => {
    if (buffer) Atomics.add(new Int32Array(buffer), 0, 1)
    process.exit(1)
  },
  cooperative: async (buffer, signal) => {
    const state = new Int32Array(buffer)
    Atomics.store(state, 0, 1)
    try {
      await delay(10000, null, { signal })
    } finally {
      Atomics.store(state, 0, 2)
    }
  },
  block: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0),
})
