---
title: shared()
description: Choose between shared integer fields, fixed layouts and JSON snapshots.
---

Create a fixed record from initial signed Int32 numbers and booleans.

```ts
import { shared, thread } from '@threadlyjs/core'

const state = shared({ progress: 0, completed: false })
const finish = thread(() => {
  state.progress = 100
  state.completed = true
})
await finish()
```

## Boundaries

Capturing `state` inside the function requires compiler support. The worker recreates accessors over the original buffer. Requesting this record without shared memory support fails immediately.

Ordinary stores replace a field. Use [atomic](../atomic/) for a contended increment. Use `fixed()` for bounded UTF-8 fields, nested records and fixed-length arrays. Use the JSON API below for a variable number of items within a byte limit.

## Dynamic JSON documents

Use `shared.json()` for a small list or nested object that changes shape. This example uses the compiler to capture the document in two tasks.

```ts
import { shared, thread } from '@threadlyjs/core'

type World = { players: { id: number; name: string }[] }
const world = shared.json<World>({ players: [] }, { capacity: 4096 })

const join = thread((id: number, name: string) => {
  world.update((draft) => {
    draft.players.push({ id, name })
  })
})

await Promise.all([join(1, 'Alex'), join(2, 'Sam')])
console.log(world.read().players.length) // 2
```

`read()` returns a private snapshot. `write(value)` replaces the document. Use `update()` for read-modify-write operations. It locks the document and runs the callback synchronously. Use `world.watch(listener)` to observe versions and call the returned function to unsubscribe.

Each write serializes the whole document. The default limit is 65,536 UTF-8 bytes. Invalid JSON data, an exception or an oversized update leaves the last snapshot intact. Main-thread writes fail immediately if another writer holds the lock. A worker can wait up to one second. See the [memory model](../../architecture/memory-model/) for failure behavior.
