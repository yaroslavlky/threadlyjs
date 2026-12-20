---
title: 'shutdown()'
---

Drain and close the pool owned by [thread()](../thread/). This example uses the [build plugin](../../getting-started/quick-start/).

```ts
import { shutdown, thread } from '@threadlyjs/core'

const square = thread((n: number) => n * n)
try {
  console.log(await square(7)) // 49
} finally {
  await shutdown()
}
```

## How it works

Calls made while shutdown is pending share the same promise. Admission stops immediately, then accepted calls get up to 5,000 ms to finish. Remaining calls reject if the deadline expires. The promise resolves after retirement and can reject if transport cleanup fails. With no pool, it resolves immediately.

While closing, a task submission rejects with `ThreadlyError: Pool is closed`. After awaiting shutdown, an existing task can create a fresh default pool. Close explicit [pools](../pool/) and dispose [actors](../actor/) through their own handles.

## API details

| API             | Contract                                                |
| --------------- | ------------------------------------------------------- |
| `shutdown()`    | No arguments. Applies to the default pool only.         |
| `5000 ms`       | Time allowed to drain before forced cancellation.       |
| `Promise<void>` | Settles after workers retire. Cleanup errors reject it. |

## TypeScript

```ts
function shutdown(): Promise<void>
```
