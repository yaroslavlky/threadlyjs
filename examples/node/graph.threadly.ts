import { atomic, shared, shutdown, thread } from '@threadlyjs/core'

const state = shared({
  count: 0,
  name: 'Threadly',
  progress: 0.75,
  items: [1, 2, 3],
  metadata: { status: 'running' },
})

const update = thread(() => {
  atomic.add(state, 'count', 1)
  state.items.push(4)
  state.metadata.status = 'completed'
  return state.metadata
})

try {
  const result = await update()
  console.log(result === state.metadata, JSON.stringify(shared.snapshot(state)))
} finally {
  await shutdown()
  await shared.close(state)
}
