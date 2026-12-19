import { serve } from '@threadlyjs/scheduler'
import { parentTransport } from '@threadlyjs/runtime'
import { threadId } from 'node:worker_threads'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

serve(parentTransport(), {
  echo: (value) => value,
  id: () => threadId,
  wait: (ms) => delay(ms, threadId),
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
