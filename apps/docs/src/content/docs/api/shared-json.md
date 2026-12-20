---
title: 'shared.json()'
---

Allocate space for two versions of a JSON document and publish whole snapshots.

```ts title="shared-json.mts"
import { shared } from '@threadlyjs/core'

const state = shared.json<{ players: string[] }>({ players: [] }, { capacity: 4096 })
state.update((draft) => {
  draft.players.push('Alex')
})
console.log(state.read().players) // ['Alex']
```

## How it works

`initial` and subsequent snapshots must use plain objects, dense arrays, strings, booleans, null and finite numbers other than negative zero. `capacity` is an integer from 1 to 2³¹ − 1 UTF-8 bytes **per snapshot**, including punctuation and escapes. Default 65,536. Actual allocation depends on host limits.

- `read()` parses a private copy. It throws `Error` if four consecutive attempts overlap writes.
- `write(value)` replaces the entire document. `update(change)` serializes read–modify–publish operations under a writer lock. Mutate the draft synchronously. A thrown error, invalid data or overflow preserves the previous snapshot. Returning a promise raises `TypeError`.
- `watch(changed)` coalesces version notifications. Call its return value to unsubscribe.

Invalid JSON data raises `TypeError`. Capacity errors raise `RangeError`. New handles fail immediately on a competing writer. Handles restored by Threadly in workers that can block may wait up to one second. If a terminated worker held the lock, confirm worker loss and recover into a fresh document from the last published value. See the [memory model](../../architecture/memory-model/).

## API details

| API              | Contract                                                |
| ---------------- | ------------------------------------------------------- |
| `initial`        | First JSON snapshot.                                    |
| `capacity`       | 1 to 2³¹ − 1 UTF-8 bytes per snapshot. Default 65,536.  |
| `read()`         | Parse a private copy.                                   |
| `write(value)`   | Publish a complete replacement.                         |
| `update(change)` | Edit a draft synchronously under the writer lock.       |
| `watch(changed)` | Subscribe to versions. Returns an unsubscribe function. |

## TypeScript

```ts
// Property on the callable shared export
const shared: {
  json<T>(initial: T, options?: { capacity?: number }): SharedJson<T>
}

interface SharedJson<T> {
  read(): T
  write(value: T): void
  update(change: (draft: T) => void): void
  watch(changed: (version: number) => void): () => void
}
```
