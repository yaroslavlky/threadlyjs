import { serve } from '@threadly/core'
import { parentTransport } from '@threadly/runtime'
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
  block: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0),
})
