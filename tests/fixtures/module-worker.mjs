import { atomic, register } from 'threadly'
import { threadId } from 'node:worker_threads'
class Echo {
  echo(value) {
    return value
  }
}
register(
  {
    add: (a, b) => a + b,
    async increment(state) {
      return atomic.add(state, 'count', 1)
    },
    alias: (a, b) => a === b,
    echo: (value) => value,
    id: () => threadId,
  },
  { Echo },
)
