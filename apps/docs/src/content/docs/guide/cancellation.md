---
title: 'Cancel a worker task'
---

Use an explicit [pool](../../api/pool/) with a registered entry. Abort obsolete requests, set a deadline that includes time in the queue, and close the pool when the owner stops accepting work.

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

Each call gets its own signal. `parallel(..., { signal })` stops admitting more items. To cancel its active tasks too, pass the same signal to `pool.run()` inside the item callback. Aborting does not return transferred buffers or roll back writes. Retry only when the operation can safely run twice.
