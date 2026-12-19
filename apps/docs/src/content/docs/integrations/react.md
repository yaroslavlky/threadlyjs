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

## Recompute when a filter changes

Use the [Vite adapter](../vite/) and named hook imports. Keep JSX outside the worker callback.

```tsx
import { useThreadMemo } from '@threadlyjs/react'

function Results({ rows, query }: { rows: string[]; query: string }) {
  const { data, pending, error } = useThreadMemo(
    () => rows.filter((row) => row.includes(query)),
    [rows, query],
  )

  if (error) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.length ?? 0} matches</output>
}
```

The compiler extracts the callback. List each captured prop or state variable by name in the inline dependency array. React compares entries with `Object.is`. A changed dependency requests cancellation and the last successful result remains visible until its replacement arrives. This example copies the rows and returns all matches on each change. If the UI needs only a count, return the length from the worker. The [orders example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react) generates the data in the worker so the host can send just the filter.

## Choose a hook

| Hook                                | Use it for                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `useThread(fn)`                     | Call `run(...args)` from an event. Read `data`, `pending` and `error`.                                    |
| `useThreadMemo(fn, deps)`           | Recompute after mount and dependency changes.                                                             |
| `useThreadReducer(reduce, initial)` | Send actions to a dedicated [actor](../../concepts/actors/). Await `dispatch(action)` for the next state. |
| `useSharedState(initial)`           | Capture a flat record in a callback. Assign fields in the worker and read frozen snapshots in React.      |
| `useSharedValue(initial)`           | Publish one scalar through `.value`.                                                                      |

Tasks use one pool per hook. The latest run wins and unmounting cancels outstanding work. Reducer actions run in order. A failed action rejects its promise and leaves the previous state intact. Use plain cloneable data for state and actions.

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
