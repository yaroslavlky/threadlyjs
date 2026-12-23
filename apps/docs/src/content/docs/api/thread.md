---
title: 'thread()'
---

Wrap a function with `thread()` to call it in a worker and `await` the result. This example uses the [quick start configuration](../getting-started/quick-start.md).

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

`sum(bytes)` starts the default pool on first use. `sum.run()` adds a deadline. The third call uses a separate [pool](pool.md) and transfers the buffer, so `bytes.byteLength` drops to `0`. Independent calls can finish in any order.

Threadly captures `offset` when you define `sum` and sends `bytes` on each call. Pass values that change as arguments. See [what crosses the worker boundary](../guide/data.md).

The compiler accepts an inline callback or a [top-level function in the same module](../guide/captures.md#reuse-a-local-function). Named functions can recurse within the worker. Without the compiler, pass a [registered entry](entry.md).

## Browser DOM access

DOM access is off by default. Install `@threadlyjs/browser` at the same version as `@threadlyjs/core`. In Vite, set `threadly({ dom: true, crossOriginIsolation: true })`. [Configure isolation headers](../integrations/vite.md) on your production server too.

```ts
import { thread } from '@threadlyjs/core'

const read = thread(() => [document.title, window.innerWidth])
console.log(await read())
console.log(await read.run([], { isolation: 'dedicated' }))
```

The compiler detects global `document` and `window` in tasks and their helpers. Local variables with those names still work as usual. Permissions apply to all such tasks in the build.

- `dom: true` lets you read live properties and query the page. Return plain data such as the title and width above. Keep DOM references in the worker.
- `dom: { allowWrites: true }` also lets you create elements, edit styles and update the tree. You can set `innerHTML` on a new local `div` before insertion. The bridge checks the markup and blocks active content and live HTML writes.
- `dom: { events: true }` enables animation frames and mutation, resize and intersection observers on `window`. Await the callback before returning. Storage and cookies require separate permissions.

Access and subscriptions end when Threadly cleans up the call or [batch](pool.md), including after failure or cancellation. A reused worker can retain timers, module state and copied data.

Use `isolation: 'dedicated'` for a fresh worker per call or batch within the pool limit. Shared data and page changes survive worker shutdown. Classic scripts and call forwarding require a [dedicated browser session](../integrations/browser.md).

## Errors and cancellation

Calling `thread(fn)` without the transform throws `TypeError` synchronously. A worker exception arrives as an `Error` with its original name and message. Cancellation rejects with `signal.reason`, and a deadline rejects with a `DOMException` named `TimeoutError`. See [pool error codes](pool.md) for queue saturation and worker failure. Close the default pool with [shutdown()](shutdown.md).

## API details

| API                        | Contract                                                     |
| -------------------------- | ------------------------------------------------------------ |
| `task`                     | Inline callback, same-module function or registered entry.   |
| `task(...args)`            | Run in the default pool and return a promise for the result. |
| `task.run(args, options?)` | Run with [pool options](pool.md#run-options).                |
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
