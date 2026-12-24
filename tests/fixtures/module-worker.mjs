import { atomic, register, taskSignal, transferResult } from '@threadlyjs/core'
import { threadId } from 'node:worker_threads'
class Echo {
  echo(value) {
    return value
  }
}
register(
  {
    async cooperative(state) {
      const signal = taskSignal()
      state.started = true
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      state.stopped = true
    },
    add: (a, b) => a + b,
    async increment(state) {
      return atomic.add(state, 'count', 1)
    },
    alias: (a, b) => a === b,
    echo: (value) => value,
    moveMixed(value) {
      transferResult(value.bytes.buffer)
      return value
    },
    id: () => threadId,
  },
  { Echo: { ctor: Echo, methods: ['echo'] } },
)
