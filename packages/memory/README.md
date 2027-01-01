# @threadlyjs/memory

Use `shared()` to edit nested state across workers, `fixed()` for a known layout or `shared.json()` to publish a whole document. Browser sharing requires a secure, cross-origin isolated context. Allocation fails if shared memory is unavailable.

## Fixed layouts

For a counter that many workers update, use `fixed({ count: 'i32', done: 'bool' })`. Fields start at zero or false. Add, subtract, exchange and compareExchange return the previous value. Arithmetic on `i32` wraps at the signed 32-bit boundary. Ordinary assignment checks range. `state.count++` can lose updates because the read and write are separate.

```ts
import { atomic, fixed } from '@threadlyjs/memory'
const data = fixed({
  count: 'i32',
  weight: 'f64',
  title: { kind: 'utf8', bytes: 48 },
  samples: { kind: 'array', element: 'f32', length: 16 },
})
atomic.add(data, 'count', 1)
data.title = 'sample'
data.samples.set(0, 0.25)
```

`fixed` also supports `i32`, `bool`, `i64` and nested schemas. Numeric leaves use aligned atomic slots, with floating-point bits encoded as integers. UTF-8 fields publish one of two bounded buffers. Concurrent writers can fail and an interrupted writer may leave the field unavailable for further writes. Fixed arrays use checked `get` and scalar `set`.

`watch(record, listener)` coalesces changes and returns an unsubscribe function. Fixed view versions can wrap. A notification never promises a multi-field snapshot. Use `mutex()` to coordinate all readers and writers of a compound invariant. Release in `finally`. Each `lock()` requests a distinct owner by default. Pass the same reserved owner token to detect recursive calls. Never reacquire an anonymous lock while holding it. Poison a known owner only after confirming its death. No automatic recovery or fairness guarantee.

## Shared graphs

**Experimental.** In 0.4, `shared()` creates a live, bounded graph even for a single field. Ordinary objects are copied on insertion. Reuse an existing node to link it twice within the same graph.
See the [layout and lifetime decisions](https://github.com/yaroslavlky/threadlyjs/blob/main/packages/memory/ARCHITECTURE.md) for capacity limits and recovery.

```ts
import { shared } from '@threadlyjs/memory'

const state = shared({ samples: [0.25], latest: 0.25 })
try {
  await shared.transaction(state, (draft) => {
    draft.samples.push(0.75)
    draft.latest = 0.75
  })
  console.log(shared.snapshot(state)) // { samples: [0.25, 0.75], latest: 0.75 }
} finally {
  await shared.close(state)
}
```

- A graph can contain plain records, arrays, maps, sets, dates, regular expressions, fixed private buffers, typed arrays, strings, numbers, booleans, BigInts, `null` and `undefined`. Cycles and aliases survive snapshots. Functions, symbols, getters and custom classes are unsupported.
- A busy graph can throw `BusyError` immediately on the host. A worker that supports blocking can wait up to 25 ms for access. Graph arithmetic uses JavaScript numbers. Transactions publish related changes together. Use a synchronous draft callback without external side effects. A conflicting commit raises `ConflictError` without replaying the callback.
- The default body capacity is 1 MiB. Nodes, live pins and participants also have separate metadata limits. `shared.collect(state)` traces reachable nodes synchronously and reclaims unreferenced storage. Drop unused references first. Retained views, running calls and actors can keep nodes alive. A full arena can raise `CapacityError` even if body bytes remain.
- Pass a graph to a task or [capture it](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/node/graph.threadly.ts) with the compiler. Stop subscribers, drain outstanding work and dispose of actors before closing the creating root. A confirmed exit outside the graph gate preserves committed edits, but losing a worker inside the gate or losing contact without confirmation can poison the graph. After `PoisonedError`, create a replacement graph from an independent snapshot taken before the failure.

## Shared JSON snapshots

`shared.json(initial, { capacity })` stores a JSON document in two fixed UTF-8 slots. Capacity defaults to 65,536 bytes **per snapshot**, including JSON punctuation and escapes. One atomic version change publishes a complete replacement. Use this for small documents whose shape changes. For a hot counter, prefer `atomic.add`.

```ts
import { shared } from '@threadlyjs/memory'

const world = shared.json<{ players: string[] }>({ players: [] }, { capacity: 4096 })
const stop = world.watch(() => console.log(world.read()))
world.update((draft) => {
  draft.players.push('Alex')
})
// Call stop() when the subscription is no longer needed.
```

- `read()` parses a private snapshot. It retries up to four times if a write overlaps the copy, then throws under sustained contention. `write(value)` replaces the entire document.
- `update(change)` holds the writer lock from reading through publication. Mutate the draft synchronously. Return values are ignored, promises and recursive writes are rejected. A thrown error, invalid data or overflow leaves the previous version intact. External side effects cannot be undone.
- Use plain objects, dense arrays, strings, finite numbers other than negative zero, booleans and null. Cycles, accessors and non-JSON values are rejected. JSON does not preserve object identity.
- `watch(world, callback)` and `world.watch(callback)` observe the same version word. Notifications can coalesce. The document stops accepting writes after 2,147,483,647 publications.
- Pass the handle to a Threadly task, nest it inside a plain object or capture it with the compiler. For manual transport use `describeJson` and `restoreJson`. New handles and manual restores fail immediately on competing writes. Threadly restores handles with the runtime's blocking capability. Only workers allowed to block wait for a competing writer, for up to one second. A terminated writer can strand the lock. Read the last published snapshot and create a fresh document after confirming worker loss.
