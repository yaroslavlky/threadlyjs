---
title: 'React hooks'
---

**Experimental.** To rerun a search whenever `query` changes, use `useThreadMemo`. These client hooks require React 18.2 or 19. Use named imports and the [Threadly compiler](../integrations/react.md) for worker callbacks.

```tsx
import { useThreadMemo } from '@threadlyjs/react'

export function Matches({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => {
    let count = 0
    for (let id = 1; id <= 1_000_000; id++) {
      if (String(id).includes(query)) count++
    }
    return count
  }, [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data ?? '…'}</output>
}
```

## How it works

- **Run on demand** with `useThread`. A new `run` or unmount requests cancellation in the hook’s one-worker pool. Only the latest run can update state. A cancelled or failed `run` rejects. `data` keeps the last successful result and starts as `undefined`.
- **Recompute on change** with `useThreadMemo`. List captured props and state by name in an inline dependency array. The hook runs after mount and whenever a dependency changes according to `Object.is`. Check `error` for the latest failure.
- **Apply actions in order** with `useThreadReducer`. The first dispatch creates an actor with the initial reducer and captures. The mailbox holds up to 64 calls. A failed action rejects and discards its draft. Remount after worker loss. Unmount gives accepted calls 5 seconds to finish.
- **Show progress** with `useSharedState` for a flat record of scalars or `useSharedValue` for a single `value`. Set initial data and mode at mount. Write fields in the worker callback. React receives frozen snapshots.

The default mode `shared` requires browser isolation and uses a 64 KiB shared arena. Concurrent field access can throw `BusyError`. `message` requires `BroadcastChannel`. Each task gets a copy, each actor keeps its copy, and the last received change to each field wins on the host. Writes can arrive after the task result. Both modes coalesce UI updates by animation frame.

## Render a graph

Use `const snapshot = useSharedSnapshot(state)` from `@threadlyjs/react` with an existing [shared graph](shared.md). Render `snapshot.samples.length` and give workers the live `state`. The hook coalesces updates by animation frame. Keep the graph stable between renders and unmount subscribers before closing the graph. This experimental hook requires browser isolation.

## API details

| API                                 | Contract                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `useThread(fn)`                     | Returns run, data, pending and error. The latest run publishes.            |
| `useThreadMemo(fn, deps)`           | Recompute after mount and dependency changes.                              |
| `useThreadReducer(fn, initial)`     | State and async dispatch backed by one actor.                              |
| `useSharedState(initial, options?)` | Frozen snapshot of a flat record.                                          |
| `useSharedValue(initial, options?)` | Snapshot with a single value field.                                        |
| `mode`                              | Default shared requires isolation. Message mode requires BroadcastChannel. |

## TypeScript

```ts
interface ThreadResult<T> {
  data: T | undefined
  pending: boolean
  error: unknown
}

interface ThreadTask<Args extends unknown[], T> extends ThreadResult<T> {
  run(...args: Args): Promise<T>
}

type ThreadDispatch<State, Action> = (action: Action) => Promise<State>
type Field = string | number | boolean | null
type Fields = Record<string, Field>
type Widen<T> = T extends number
  ? number
  : T extends boolean
    ? boolean
    : T extends string
      ? string
      : null
type Snapshot<T> = { -readonly [K in keyof T]: Widen<T[K]> }

interface SharedStateOptions {
  mode?: 'shared' | 'message'
}

function useThread<Args extends unknown[], Result>(
  task: (...args: Args) => Result,
): ThreadTask<Args, Awaited<Result>>
function useThreadMemo<Result>(
  compute: () => Result,
  dependencies: DependencyList,
): ThreadResult<Awaited<Result>>
function useThreadReducer<State, Action>(
  reducer: (state: State, action: Action) => State | Promise<State>,
  initial: State,
): [State, ThreadDispatch<State, Action>]
function useSharedState<T extends Fields>(initial: T, options?: SharedStateOptions): Snapshot<T>
function useSharedSnapshot<T extends object>(graph: SharedHandle<T>): Readonly<T>
function useSharedValue<T extends Field>(
  initial: T,
  options?: SharedStateOptions,
): { value: Widen<T> }
```
