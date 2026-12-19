---
title: pool()
---

**Planned · runtime API.** Own a set of workers and limit the backlog.

```ts
const workers = pool({ size: 2, maxQueue: 8 })
try {
  await workers.run(addEntry, [10, 20], { timeoutMs: 500 })
} finally {
  await workers.close()
}
```

## Admission and shutdown

Here `addEntry` represents a registered task. This pool would allow two active tasks and eight waiting jobs. The deadline starts at submission. An optional AbortSignal lets the caller withdraw work.

Closing stops new submissions and drains accepted work up to a deadline. An interrupted worker may already have produced side effects.
