---
title: shared()
---

**Planned · runtime API.** Create a fixed record from initial signed Int32 numbers and booleans.

```ts
const state = shared({ progress: 0, completed: false })
const finish = thread(() => {
  state.progress = 100
  state.completed = true
})
await finish()
```

## Boundaries

Capturing `state` inside the function requires compiler support. The worker would recreate accessors over the original buffer. Requesting this record without shared memory support should fail immediately.

Ordinary stores replace a field. Use [atomic](../atomic/) for a contended increment. Strings, nested records and growable arrays are outside the first layout.
