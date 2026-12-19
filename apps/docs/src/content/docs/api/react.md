---
title: 'React hooks'
---

Experimental client hooks in `@threadlyjs/react`. Supported React versions are 18.2 and 19. Worker callbacks require named imports and the compiler transform. See the [React tutorial](../../integrations/react/).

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
function useSharedValue<T extends Field>(
  initial: T,
  options?: SharedStateOptions,
): { value: Widen<T> }
```

- **useThread** uses a one-worker pool. The latest `run` can publish state, and a newer run or unmount requests cancellation. `run` rejects on cancellation or failure. `data` retains the last successful result and initially is `undefined`.
- **useThreadMemo** compares dependencies with `Object.is` and runs after mount and changes. List captured props and state as identifiers in an inline dependency array. The exposed state includes `error` for the latest failure.
- **useThreadReducer** opens a dedicated actor at first dispatch and retains the initial reducer and captures. The 64-call mailbox runs actions in order. A failed action rejects its promise and discards the draft. Worker loss invalidates the actor until remount. Unmount drains it with the actor's five-second limit.
- **useSharedState** takes a flat record of scalars. **useSharedValue** uses the same mechanism for a single `value` field. Initial data and mode are fixed at mount. React receives frozen snapshots. Assign fields in the extracted callback.

The default mode `shared` requires browser isolation and uses a 65,536-byte snapshot limit. `message` requires `BroadcastChannel`. Each task gets a copy, each actor keeps its copy, and the last received change to each field wins on the host. Writes can arrive after the task result. Both modes coalesce UI updates by animation frame.
