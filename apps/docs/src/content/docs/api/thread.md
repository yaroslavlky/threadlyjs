---
title: 'thread()'
---

Run a registered function in the default pool. The compiler accepts an inline callback or a [top-level function from the same module](../../guide/captures/#reuse-a-local-function). Use the [quick start configuration](../../getting-started/quick-start/) for this example.

```ts title="task.ts"
import { pool, shutdown, thread } from '@threadlyjs/core'

const offset = 1
const sum = thread((bytes: Uint8Array) => bytes.reduce((n, byte) => n + byte, offset))
const workers = pool({ size: 1 })
try {
  const bytes = Uint8Array.of(3, 5)
  console.log(await sum(bytes)) // 9
  console.log(await sum.run([bytes], { timeoutMs: 2000 })) // 9
  console.log(await workers.run(sum, [bytes], { transfer: [bytes.buffer] })) // 9
  console.log(bytes.byteLength) // 0
} finally {
  await Promise.all([workers.close(), shutdown()])
}
```

## How it works

`task` is a function extracted at build time or a typed [worker entry](../entry/). The returned function takes the same arguments and resolves with the awaited result. The first call creates the pool lazily. Results can arrive out of submission order.

Arguments cross the worker boundary at each call. The compiler snapshots ordinary captures when binding the function. Pass changing values as arguments and see the [data rules](../../guide/data/) for shared handles and unsupported values.

A named recursive function can call itself in the same worker. Scheduling a separate task at each recursive step is outside the transform.

## Browser DOM access

Install `@threadlyjs/browser` at the same version as `@threadlyjs/core`. Enable `dom: true` in the browser build. With Vite use `threadly({ dom: true, crossOriginIsolation: true })` and configure [isolation on your production server](../../integrations/vite/).

```ts
import { thread } from '@threadlyjs/core'

const read = thread(() => [document.title, window.innerWidth])
console.log(await read())
console.log(await read.run([], { isolation: 'dedicated' }))
```

The compiler detects free `document` and `window` references in tasks and their helpers. Local bindings keep their meaning. The grant lasts for one submission or a whole `pool.batch`, including cleanup after rejection or cancellation. Return plain data and keep element references in the worker.

The pool can reuse a worker after access ends. Timers, module state and copied data can outlive a call. Use `isolation: 'dedicated'` to start a fresh worker for one submission. A [batch](../pool/) shares one worker across all calls in that submission. Pool limits still apply. Shared memory and changes to the page can outlive the worker.

DOM access defaults to off. With `dom: true`, the proxy reads live properties and allows query methods such as `document.querySelectorAll`. Set `dom: { allowWrites: true }` to create elements, edit styles and update the tree. Storage and cookies have separate permissions. These settings apply to all automatic DOM tasks in the build. See [the browser package](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser) for details.

With `dom: { events: true }`, use `window.requestAnimationFrame` or create a `window.MutationObserver`, `window.ResizeObserver` or `window.IntersectionObserver`. Await the callback before returning. Automatic event subscriptions end with the job or batch. With writes enabled, you can also set `innerHTML` on a newly created local div before inserting it. The bridge validates the tree and rejects active markup. Live HTML writes remain disabled. Classic script loading and call forwarding require a dedicated browser session.

## Errors and cancellation

Calling `thread(fn)` without the transform throws `TypeError` synchronously. A worker exception arrives as an `Error` with its original name and message. Cancellation rejects with `signal.reason`, and a deadline rejects with a `DOMException` named `TimeoutError`. See [pool error codes](../pool/) for queue saturation and worker failure. Close the default pool with [shutdown()](../shutdown/).

## API details

| API                        | Contract                                                     |
| -------------------------- | ------------------------------------------------------------ |
| `task`                     | Inline callback, same-module function or registered entry.   |
| `task(...args)`            | Run in the default pool and return a promise for the result. |
| `task.run(args, options?)` | Run with [pool options](../pool/#run-options).               |
| `task.entry`               | Read-only reference to the worker source and key.            |

## TypeScript

```ts
type Callable = (...args: never[]) => unknown

interface Task<F extends Callable> {
  (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>>
  run(args: Parameters<F>, options?: RunOptions): Promise<Awaited<ReturnType<F>>>
  readonly entry: Entry<F>
}

function thread<F extends Callable>(task: Entry<F> | F): Task<F>
```
