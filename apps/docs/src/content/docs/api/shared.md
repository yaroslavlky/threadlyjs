---
title: shared()
---

**Preview · runtime API.** Create a fixed record from initial signed Int32 numbers and booleans.

```ts
const state = shared({ progress: 0, completed: false })
const finish = thread(() => {
  state.progress = 100
  state.completed = true
})
await finish()
```

## Boundaries

Capturing `state` inside the function requires compiler support. The worker recreates accessors over the original buffer. Requesting this record without shared memory support fails immediately.

Ordinary stores replace a field. Use [atomic](../atomic/) for a contended increment. Use `fixed()` for bounded UTF-8 fields, nested records and fixed-length arrays. Growable collections remain experimental research.
