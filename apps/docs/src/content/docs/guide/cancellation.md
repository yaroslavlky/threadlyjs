---
title: 'Cancel a worker task'
---

Pass `signal` and `timeoutMs` to a task's `run` method. A search box can abort the previous request on each edit. The [photo histogram](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/exposure) cancels the previous analysis when the user selects another image.

```ts
const controller = new AbortController()
const result = countOrders.run(['777'], { signal: controller.signal, timeoutMs: 2000 })
controller.abort(new Error('Superseded'))
await result.catch((error) => console.log(error.message)) // Superseded
```

Here `countOrders` comes from the [quick start](../../getting-started/quick-start/). For a separate concurrency limit, submit it to [pool.run()](../../api/pool/). The same controls work with a manually registered worker.

Save the worker and host below in the same Node.js 24 ESM project with `@threadlyjs/core@next`. Run `node main.mjs`. The abort reason is printed even when the worker is still starting.

```js title="worker.mjs"
// worker.mjs
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

```js title="main.mjs"
// main.mjs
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

A queued call is removed. An active call rejects on the host. The worker receives a stop message and can pass its [taskSignal()](../../api/task-signal/) to a cancellable operation, as the timer does above. CPU loops must yield to the worker event loop for that message to arrive. The scheduler retires a worker still busy 50 ms after requesting a stop. A deadline rejects with `DOMException` named `TimeoutError`.

Each call gets its own signal. `parallel(..., { signal })` stops admitting more items. To cancel its active tasks too, pass the same signal to `task.run()` or `pool.run()` inside the item callback. Aborting does not return transferred buffers or roll back writes. Retry only when the operation can safely run twice.
