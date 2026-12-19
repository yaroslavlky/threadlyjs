---
title: React
description: Run a computation in a worker and render its results from React.
---

The hooks are experimental. In a React 18.2 or 19 project, configure the [Vite adapter](../vite/) and install the packages below.

```sh
npm install @threadlyjs/core@next @threadlyjs/react@next
npm install -D @threadlyjs/unplugin@next
```

Run `pnpm build` and `pnpm exec vite examples/react` from the repository root. The example filters one million generated orders and runs a separate scan with progress updates.

## Recompute when the query changes

The working example keeps order generation and aggregation in one imported module. Pass the query across the boundary and render counts from the returned summary.

```tsx
import { useThreadMemo } from '@threadlyjs/react'
import { summarize } from './orders.js'

function Results({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => summarize(query), [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.count ?? 0} matches</output>
}
```

Open the example and type `777`. The report shows 3,700 matching orders. Start the independent scan and change the filter while progress updates. The previous report stays on screen as the next one runs. Keep JSX in the component and list each captured prop or state variable by name in the inline dependency array. Use the [hook reference](../../api/react/) for cancellation, cleanup and state contracts.

[Full order analysis example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react)

## Dispatch actions in order

```tsx
import { useThreadReducer } from '@threadlyjs/react'

function Counter() {
  const [count, dispatch] = useThreadReducer((n: number, by: number) => n + by, 0)
  return <button onClick={() => dispatch(1).catch(console.error)}>{count}</button>
}
```

The first action starts the actor. It retains the initial reducer and its captures until unmount. Its mailbox holds up to 64 calls, including the active one. If the worker exits, remount the component to create a fresh actor.

## Publish progress

For pages without isolation, opt into messages on each state hook.

```tsx
import { useSharedValue, useThread } from '@threadlyjs/react'

function Scan({ rows }: { rows: string[] }) {
  const progress = useSharedValue(0, { mode: 'message' })
  const { run, pending, data, error } = useThread((input: string[]) => {
    progress.value = 0
    let empty = 0
    for (let i = 0; i < input.length; i++) {
      if (!input[i]?.trim()) empty++
      if ((i + 1) % 1000 === 0) progress.value = (i + 1) / input.length
    }
    progress.value = 1
    return empty
  })

  return (
    <>
      <button disabled={pending} onClick={() => run(rows).catch(console.error)}>
        Scan rows
      </button>
      <progress value={progress.value} max={1} />
      <output>{error ? String(error) : data}</output>
    </>
  )
}
```

The worker counts blank rows and reports progress every thousand rows. Messages and the result arrive independently, so use `pending` to tell when the task finishes.

The same option works with `useSharedState({ done: false }, { mode: 'message' })`. Tasks get a copy at submission. Reducers keep a copy for their lifetime. Writes travel back to React through `BroadcastChannel`. Each field takes the last value received. Workers cannot see each other's changes live.

The default mode, `shared`, requires [browser isolation](../../getting-started/requirements/). Each field assignment publishes one JSON snapshot, up to 65,536 UTF-8 bytes. Enable headers with the [Vite option](../vite/) during development. Missing isolation raises an error.

Choose the mode at mount. Both modes batch React notifications by animation frame. Cancelling a task cannot undo shared writes or retract sent messages.
