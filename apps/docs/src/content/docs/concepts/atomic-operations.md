---
title: Atomic operations
description: Why two concurrent increments can lose an update and how atomic.add prevents it.
---

An atomic read-modify-write updates one integer slot as a single operation relative to other atomic accesses.

## A lost increment

Imagine two workers both reading 7. Both calculate 8 and both store 8. This execution is possible with `state.counter++` even when every getter and setter uses Atomics.

```ts
// Each call adds one and returns the previous value.
const previous = atomic.add(state, 'counter', 1)
```

Two such calls starting at 7 would return 7 and 8 in some order, leaving 9. This guarantee applies to one slot. See the [atomic reference](../../api/atomic/) for integer limits.
