---
title: React
description: Run a computation in a worker and render its results from React.
---

`@threadly/react` is an experimental workspace package. Run `pnpm build` and `pnpm exec vite examples/react` from the repository root. The example filters one million generated orders and runs a separate scan with progress updates.

## Recompute when a filter changes

Use the [Vite adapter](../vite/) and named hook imports. Keep JSX outside the worker callback.

```tsx
import { useThreadMemo } from '@threadly/react'

function Results({ rows, query }: { rows: string[]; query: string }) {
  const { data, pending, error } = useThreadMemo(
    () => rows.filter((row) => row.includes(query)),
    [rows, query],
  )

  if (error) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.length ?? 0} matches</output>
}
```

The compiler extracts the callback. List each captured prop or state variable by name in the inline dependency array. React compares entries with `Object.is`. A changed dependency requests cancellation and the last successful result remains visible until its replacement arrives. For large inputs, measure copying costs too.

## Choose a hook

| Hook                                | Use it for                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `useThread(fn)`                     | Call `run(...args)` from an event. Read `data`, `pending` and `error`.                                    |
| `useThreadMemo(fn, deps)`           | Recompute after mount and dependency changes.                                                             |
| `useThreadReducer(reduce, initial)` | Send actions to a dedicated [actor](../../concepts/actors/). Await `dispatch(action)` for the next state. |
| `useSharedState(initial)`           | Capture a flat record in a callback. Assign fields in the worker and read frozen snapshots in React.      |
| `useSharedValue(initial)`           | Publish one scalar through `.value`.                                                                      |

Tasks use one pool per hook. The latest run wins and unmounting cancels outstanding work. Reducer actions run in order. A failed action rejects its promise and leaves the previous state intact. Use plain cloneable data for state and actions.

## Publish progress

For pages without isolation, opt into messages on each state hook.

```tsx
const progress = useSharedValue(0, { mode: 'message' })
const job = useThread(() => {
  for (let i = 1; i <= 100; i++) {
    processChunk(i)
    progress.value = i
  }
})
```

Import `processChunk` from a worker-safe module. The same option works with `useSharedState({ done: false }, { mode: 'message' })`. Tasks get a copy at submission. Reducers keep a copy for their lifetime. Writes travel back to React through `BroadcastChannel`. Each field takes the last value received. Workers cannot see each other's changes live.

The default mode, `shared`, requires [browser isolation](../../getting-started/requirements/). Each field assignment publishes one JSON snapshot, up to 65,536 UTF-8 bytes. Enable headers with the [Vite option](../vite/) during development. Missing isolation raises an error.

Choose the mode at mount. Both modes batch React notifications by animation frame. Cancelling a task cannot undo shared writes or retract sent messages.
