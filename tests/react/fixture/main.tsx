import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  useSharedSnapshot,
  useSharedState,
  useSharedValue,
  useThread,
  useThreadMemo,
  useThreadReducer,
} from '@threadlyjs/react'
import { taskSignal, shared } from '@threadlyjs/core'
import { applyAction } from './reduce.js'

function checkedDouble(input: number) {
  if (input < 0) throw new Error('Invalid input')
  return input * 2
}

function GraphExample() {
  const [graph] = useState(() => shared({ history: [1] }))
  const snapshot = useSharedSnapshot(graph)
  const append = useThread((state: typeof graph) => state.history.push(2))
  return (
    <>
      <button onClick={() => append.run(graph)}>Append</button>
      <output id="graph">{snapshot.history.join(',')}</output>
    </>
  )
}

function App() {
  const [query, setQuery] = useState('first')
  const [actions, setActions] = useState('')
  const mode = location.search === '?messages' ? 'message' : 'shared'
  const state = useSharedState({ progress: 0, completed: false }, { mode })
  const aborted = useSharedValue(false, { mode })
  const accepted = useSharedValue(0, { mode })
  const [counter, dispatch] = useThreadReducer(
    async (state: { total: number }, action: number) => {
      const next = await applyAction(state, action)
      accepted.value = next.total
      return next
    },
    { total: 0 },
  )

  const search = useThreadMemo(async () => {
    if (query === 'slow') {
      const signal = taskSignal()
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted.value = true
          resolve()
        })
        state.progress = 1
      })
    }
    return query.toUpperCase()
  }, [query])

  const task = useThread((input: number) => {
    const result = checkedDouble(input)
    for (let i = 1; i <= 100; i++) state.progress = i
    state.completed = true
    return result
  })

  async function submit() {
    const pending = [dispatch(1), dispatch(-5), dispatch(2)]
    const results = await Promise.allSettled(pending)
    setActions(
      results
        .map((result) =>
          result.status === 'fulfilled' ? result.value.total : result.reason.message,
        )
        .join(','),
    )
  }

  return (
    <>
      {mode === 'shared' && <GraphExample />}
      <button onClick={() => setQuery('slow')}>Slow</button>
      <button onClick={() => setQuery('latest')}>Latest</button>
      <button onClick={() => task.run(21)}>Run</button>
      <button onClick={() => task.run(-1)}>Fail</button>
      <button onClick={submit}>Submit</button>
      <output id="search">
        {search.data}/{String(search.pending)}/{String(search.error)}
      </output>
      <output id="aborted">{String(aborted.value)}</output>
      <output id="task">
        {task.data}/{String(task.pending)}/{String(task.error)}
      </output>
      <output id="shared">
        {state.progress}/{String(state.completed)}/{String(Object.isFrozen(state))}
      </output>
      <output id="accepted">{accepted.value}</output>
      <output id="reducer">
        {counter.total}/{actions}
      </output>
    </>
  )
}

const root = createRoot(document.getElementById('root')!)
root.render(
  <StrictMode>
    <App />
  </StrictMode>,
)
document.addEventListener('unmount', () => root.unmount())
