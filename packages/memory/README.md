# @threadlyjs/memory

`shared({ count: 0, done: false })` creates a fixed, non-extensible record. Its Int32 header stores a marker, field count, version and a flag indicating that a subscriber has registered. Slots follow in sorted key order. Boolean encodings are 0 and 1. `describe` and `restore` move a schema and a SharedArrayBuffer reference between trusted participants. Treat descriptors and raw bytes as internal data.

Use `atomic.add(state, 'count', 1)` for a contended update. Add, subtract and exchange return the previous value. Arithmetic wraps as signed Int32. Ordinary assignment checks range. `state.count++` can lose updates because the read and write are separate.

```ts
import { fixed } from '@threadlyjs/memory'
const data = fixed({
  weight: 'f64',
  title: { kind: 'utf8', bytes: 48 },
  samples: { kind: 'array', element: 'f32', length: 16 },
})
data.title = 'sample'
data.samples.set(0, 0.25)
```

`fixed` also supports `i32`, `bool`, `i64` and nested schemas. Numeric leaves use aligned atomic slots, with floating-point bits encoded as integers. UTF-8 fields publish one of two bounded buffers. Concurrent writers can fail and an interrupted writer may leave the field unavailable for further writes. Fixed arrays use checked `get` and scalar `set`. Dynamic allocation remains [research](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks/heap).

`watch(record, listener)` coalesces changes and returns an unsubscribe function. The version can wrap. A notification never promises a multi-field snapshot. Use `mutex()` to coordinate all readers and writers of a compound invariant. Release in `finally`. Each `lock()` requests a distinct owner by default. Pass the same reserved owner token to detect recursive calls. Never reacquire an anonymous lock while holding it. Poison a known owner only after confirming its death. No automatic recovery or fairness guarantee.

Browser sharing requires a secure, cross-origin isolated context. Unsupported sharing fails explicitly.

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
- Pass the handle directly to a Threadly task or capture it with the compiler. For manual transport use `describeJson` and `restoreJson`. New handles and manual restores fail immediately on competing writes. Threadly restores handles with the runtime's blocking capability. Only workers allowed to block wait for a competing writer, for up to one second. A terminated writer can strand the lock. Read the last published snapshot and create a fresh document after confirming worker loss.
