---
title: 'shutdown()'
---

Drain and close the pool owned by [thread()](../thread/).

```ts
function shutdown(): Promise<void>
```

Calls made while shutdown is pending share the same promise. Admission stops immediately, then accepted calls get up to 5,000 ms to finish. Remaining calls reject if the deadline expires. The promise resolves after retirement and can reject if transport cleanup fails. With no pool, it resolves immediately.

While closing, a task submission rejects with `ThreadlyError: Pool is closed`. After awaiting shutdown, an existing task can create a fresh default pool. Close explicit [pools](../pool/) and dispose [actors](../actor/) through their own handles.
