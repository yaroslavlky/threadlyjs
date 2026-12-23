---
title: Cancel a worker task
description: Cancel stale requests, set a deadline and stop work inside the worker.
---

When a user edits a search, abort the previous request. Take `countOrders` from the [quick start](../getting-started/quick-start.md) and replace the call inside `try` with this one.

```ts
const controller = new AbortController()
const result = countOrders.run(['777'], { signal: controller.signal, timeoutMs: 2000 })
controller.abort(new Error('Superseded'))
await result.catch((error) => console.log(error.message)) // Superseded
```

The promise rejects with your abort reason. Without the explicit abort, `timeoutMs` gives the call two seconds **including queue time**. If the deadline expires, the promise rejects with a `DOMException` named `TimeoutError`.

## Stop work inside the worker

Pass [taskSignal()](../api/task-signal.md) to a cancellable operation. This Node.js 24 example stops a timer. Save both files together in a project with `@threadlyjs/core` and run `node main.mjs`. It prints `Superseded`.

```js title="worker.mjs"
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

```js title="main.mjs"
import { entry, pool } from '@threadlyjs/core'

const pause = entry(new URL('./worker.mjs', import.meta.url), 'pause@1')
const workers = pool({ size: 1 })
const controller = new AbortController()

try {
  await workers.run(pause, [1]) // Start and warm the worker.
  const call = workers.run(pause, [1000], { signal: controller.signal, timeoutMs: 2000 })
  setTimeout(() => controller.abort(new Error('Superseded')), 25)
  await call
} catch (error) {
  console.log(error.message) // Superseded
} finally {
  await workers.close()
}
```

## What cancellation changes

- **Queued job** — The pool removes it before it starts.
- **Active job** — The host rejects the promise and sends a stop request. A CPU loop must yield to the worker event loop to receive it. The scheduler retires a worker still busy after 50 ms.
- **[parallel()](../api/parallel.md)** — The signal stops new submissions. Pass it to `task.run()` or `pool.run()` inside the callback to cancel active jobs too.

Cancellation cannot undo writes or return [transferred buffers](data.md). Retry only if running the operation twice is safe.
