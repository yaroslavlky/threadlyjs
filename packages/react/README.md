# @threadlyjs/react

Experimental React 18.2 and 19 hooks for client components. Install `@threadlyjs/react@next` and `@threadlyjs/core@next` in your React app. From the repository root, run `pnpm build` and `pnpm exec vite examples/react` to try the [order analysis example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react). It scans a million generated orders in a worker and sends progress messages without cross-origin isolation.

Use the [Vite adapter](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/unplugin) or another Threadly compiler integration. Import hooks by name from `@threadlyjs/react`. The compiler extracts the callback and its worker-safe imports. JSX, React and the dependency array stay on the host. A missing transform raises an error. The `@threadlyjs/react/worker` entry is for generated modules.

## Start a job

```tsx
import { useSharedState, useThread } from '@threadlyjs/react'

function Sort({ numbers }: { numbers: number[] }) {
  const state = useSharedState({ completed: false }, { mode: 'message' })
  const { run, data, pending, error } = useThread((input: number[]) => {
    state.completed = false
    const sorted = input.sort((a, b) => a - b)
    state.completed = true
    return sorted
  })

  return (
    <button disabled={pending} onClick={() => run(numbers)}>
      {error ? String(error) : pending ? 'Sorting…' : state.completed ? data?.length : 'Sort'}
    </button>
  )
}
```

`run` returns a promise. Each hook owns a one-worker pool, started on demand. A newer run aborts its predecessor and only the latest can publish data or an error. The previous successful data stays visible. Unmounting cancels outstanding work and closes that pool. Worker-side effects can outlive cancellation. Use `taskSignal()` from `@threadlyjs/core` for cooperative cancellation.

## Recompute from dependencies

```tsx
const { data, pending, error } = useThreadMemo(
  () => rows.filter((row) => row.includes(query)),
  [rows, query],
)
```

React compares dependencies with `Object.is` after each render. List captured props and state as identifiers in an inline array. Keep their references stable between changes. Ordinary data is copied on submission, so repeatedly sending large arrays can be expensive. The example generates rows inside the worker and sends only the filter.

## Publish progress

`useSharedValue(0)` returns an object with a `value` field. `useSharedState({ progress: 0, done: false })` supports a flat record of JSON scalars. Initial values apply once per mount. Capture the object directly in a worker callback and assign fields there. React receives frozen snapshots through `useSyncExternalStore`. Shared snapshots passed as ordinary arguments are copies.

Choose a mode at mount. Remount to change modes. Both modes coalesce React updates by animation frame. Keep writes infrequent since every assignment still has a cost.

```ts
const progress = useSharedValue(0, { mode: 'message' })
const state = useSharedState({ progress: 0, done: false }, { mode: 'shared' })
```

- **`shared` (default)** uses `SharedArrayBuffer`. Each assignment publishes a complete [shared JSON document](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/memory#shared-json-snapshots) with a 65,536-byte UTF-8 limit. Two assignments are separate publications. A terminated writer can strand the document lock. Remount after confirming worker loss. Browser pages need cross-origin isolation. Use `threadly({ crossOriginIsolation: true })` for Vite dev and preview, and [configure the deployment server](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/unplugin#browser-isolation) separately. Missing isolation raises an error.
- **`message`** requires `BroadcastChannel`. Each task gets a copy of the latest fields received by the host at submission. A reducer takes its copy once when its actor starts. Worker reads see local writes. Each assignment sends a field change to the host asynchronously. The last received value for each field wins. Other workers receive no live updates. Do not rely on atomic operations, a global write order or delivery before the task promise resolves. Cancellation cannot recall messages already sent.

## Dispatch in order

```tsx
const [count, dispatch] = useThreadReducer((state: number, by: number) => state + by, 0)
const next = await dispatch(2) // In an event handler
```

The first action starts a dedicated actor. It retains the initial reducer and its captures for the mount. Use plain structured-cloneable state and actions. Each dispatch resolves with the resulting state, in mailbox order. An exception rejects that dispatch and discards the draft. The actor accepts 64 outstanding actions. A crash invalidates the actor. Remount to start over. Unmounting drains the mailbox with the actor's five-second shutdown limit.
