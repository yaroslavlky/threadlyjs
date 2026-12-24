---
title: React
description: Run a search when props change, dispatch actions in order and show progress.
---

Use `useThreadMemo` to recalculate when a prop changes, `useThread` to run on demand and `useThreadReducer` to keep state in a worker. These [hooks](../api/react.md) are experimental. In React 18.2 or 19, configure [Vite](vite.md) and install the packages.

```sh
npm install @threadlyjs/core @threadlyjs/react
npm install -D @threadlyjs/unplugin
```

## Recompute when the query changes

In the [order search](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react), the worker generates a million orders and counts matches. Only the query and summary cross the worker boundary. Keep JSX in the component and list each captured prop or state variable by name in the dependency array.

```tsx
import { useThreadMemo } from '@threadlyjs/react'
import { summarize } from './orders.js'

function Results({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => summarize(query), [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.count ?? 0} matches</output>
}
```

From the repository root, run `pnpm build` and `pnpm exec vite examples/react`. Enter `777` to see 3,700 matches. Edit the query again. The previous report stays visible while `pending` is true.

## Dispatch actions in order

Use a reducer when each action depends on the previous result.

```tsx
import { useThreadReducer } from '@threadlyjs/react'

function Counter() {
  const [count, dispatch] = useThreadReducer((n: number, by: number) => n + by, 0)
  return <button onClick={() => dispatch(1).catch(console.error)}>{count}</button>
}
```

The first action starts an actor. It retains the initial reducer and its captures until unmount. Its queue holds up to 64 calls, including the active one. If the worker exits, remount the component to create a fresh actor.

## Publish progress

This scan counts blank rows and reports progress every thousand rows. It works without isolation because `useSharedValue` explicitly uses messages.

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

Use `pending` to tell when the scan finishes. Progress messages can arrive separately from the result. Choose the mode when mounting `useSharedValue` or `useSharedState`.

- **`message`** — A task receives a copy at submission. A reducer keeps its copy for its lifetime. Writes reach React through `BroadcastChannel`. The last received value wins for each field. Workers cannot see each other's changes live.
- **`shared`** (default) — Requires [browser isolation](../getting-started/requirements.md). Workers update individual fields in a 64 KiB shared arena. Concurrent access can throw `BusyError`.

Both modes batch React notifications by animation frame. Cancelling a task cannot undo shared writes or retract sent messages.
