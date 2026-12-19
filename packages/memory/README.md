# @threadly/memory

`shared({ count: 0, done: false })` creates a fixed, non-extensible record. Its Int32 header stores a marker, field count, version and a flag indicating that a subscriber has registered. Slots follow in sorted key order. Boolean encodings are 0 and 1. `describe` and `restore` move a schema and a SharedArrayBuffer reference between trusted participants. Treat descriptors and raw bytes as internal data.

Use `atomic.add(state, 'count', 1)` for a contended update. Add, subtract and exchange return the previous value. Arithmetic wraps as signed Int32. Ordinary assignment checks range. `state.count++` can lose updates because the read and write are separate.

```ts
import { fixed } from '@threadly/memory'
const data = fixed({
  weight: 'f64',
  title: { kind: 'utf8', bytes: 48 },
  samples: { kind: 'array', element: 'f32', length: 16 },
})
data.title = 'sample'
data.samples.set(0, 0.25)
```

`fixed` also supports `i32`, `bool`, `i64` and nested schemas. Numeric leaves use aligned atomic slots, with floating-point bits encoded as integers. UTF-8 fields publish one of two bounded buffers. Concurrent writers can fail and an interrupted writer may leave the field unavailable for further writes. Fixed arrays use checked `get` and scalar `set`. Dynamic allocation remains [research](../../benchmarks/heap).

`watch(record, listener)` coalesces changes and returns an unsubscribe function. The version can wrap. A notification never promises a multi-field snapshot. Use `mutex()` to coordinate all readers and writers of a compound invariant. Release in `finally`. Each `lock()` requests a distinct owner by default. Pass the same reserved owner token to detect recursive calls. Never reacquire an anonymous lock while holding it. Poison a known owner only after confirming its death. No automatic recovery or fairness guarantee.

Browser sharing requires a secure, cross-origin isolated context. Unsupported sharing fails explicitly.
