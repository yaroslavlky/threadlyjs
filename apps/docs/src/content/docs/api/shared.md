---
title: 'shared()'
---

**Experimental.** Use `shared()` when several workers need to edit the same nested data. It copies your input once. Pass the resulting view [as an argument](../guide/data.md) or [capture it](../guide/captures.md). A worker can change a field or append an item without sending the whole object back.

## Commit related changes

This worker appends a sample and updates the latest reading in one transaction. `shared.snapshot(state)` reads both fields together and gives the caller a private JavaScript object.

```ts
import { shared, shutdown, thread } from '@threadlyjs/core'

const state = shared({ samples: [0.25], latest: 0.25 })
const record = thread(async (sample: number) => {
  await shared.transaction(state, (draft) => {
    draft.samples.push(sample)
    draft.latest = sample
  })
})

try {
  await record(0.75)
  console.log(shared.snapshot(state)) // { samples: [0.25, 0.75], latest: 0.75 }
} finally {
  await shutdown()
  await shared.close(state)
}
```

## What you can share

Start with an ordinary mutable object or array. Values can include strings, booleans, numbers (including `NaN`, infinities and `-0`), BigInts, `null`, `undefined`, maps, sets, dates, regular expressions, fixed-length `ArrayBuffer` objects and typed arrays. Cycles and repeated references survive a snapshot. Functions, symbols, accessors, custom classes and `DataView` are unsupported.

Objects use ordinary writable, enumerable and configurable data properties. The names `__proto__`, `prototype` and `constructor` are reserved. RegExp values need their default `lastIndex` of zero. You can reuse a node inside its graph. To copy it into another graph, take a snapshot first.

## Access and cleanup

- **Read and write.** An array push is one mutation. `state.latest++` can lose updates. Use [atomic.add()](atomic.md) for a number. If the graph is busy, direct access and `shared.snapshot(state)` can throw `BusyError` immediately on the host. Workers that support blocking may wait up to 25 ms. Use a snapshot for native array methods or a consistent multi-field read.
- **Commit.** `shared.transaction(state, edit, { signal, timeoutMs })` waits asynchronously for access. The default budget of 5 seconds includes editing. Use only the draft in a synchronous callback. Never save it or start another transaction inside the callback. A throw, cancellation before commit or a version conflict discards the draft. Retry a `ConflictError` explicitly. External side effects cannot be undone.
- **Manage space.** `shared(initial, { capacity })` defaults to 1 MiB for data plus metadata. A full arena can throw `CapacityError`. Release unused views before calling `shared.collect(state)`. Collection is synchronous, so run it in a worker for large graphs.
- **Close.** Task views expire after the call. Actors can hold nodes until disposal. Drain the pool and dispose of actors before closing the original root. A cancelled call can still be running. `shared.close()` rejects while the graph is in use. If worker loss causes `PoisonedError`, rebuild from a saved snapshot.

Use [watch()](synchronization.md#watch) to subscribe to changes. Browsers require [cross-origin isolation](../getting-started/requirements.md). If shared memory is unavailable, creating a graph throws.

## Upgrading from 0.3

Even `shared({ count: 0 })` now uses JavaScript numbers, a graph lock and explicit cleanup. To keep native Int32 atomics and wraparound, use [fixed({ count: 'i32' })](fixed.md). Use [shared.json()](shared-json.md) if readers need independent JSON documents. Rebuild the host and workers together.

| Operation                         | Result                                                               |
| --------------------------------- | -------------------------------------------------------------------- |
| `shared.snapshot(state)`          | A private JS copy that preserves cycles and repeated references      |
| `shared.transaction(state, edit)` | One commit for all edits to the draft, or a rejection                |
| `shared.collect(state)`           | Reclaims unreachable nodes in the arena                              |
| `await shared.close(state)`       | Invalidates the owner's views after workers release their references |

## TypeScript

Call the helpers as methods of `shared`, for example `shared.snapshot(state)`.

```ts
function shared<T extends object>(initial: T, options?: SharedOptions): Shared<T> & SharedRoot
function snapshot<T extends object>(state: SharedHandle<T>): T
function transaction<T extends object>(
  state: SharedHandle<T>,
  edit: (draft: Shared<T>) => void,
  options?: TransactionOptions,
): Promise<void>
function collect(state: SharedHandle): void
function close(root: SharedRoot): Promise<void>
```
