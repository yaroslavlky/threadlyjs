# @threadlyjs/core

```sh
npm install @threadlyjs/core
```

Use a static entry when you own the worker module. Register stable keys in the worker and change the key when its contract changes.

```ts
// worker.mjs
import { register } from '@threadlyjs/core'
register({ 'add@1': (a, b) => a + b })
```

```ts
// main.ts
import { entry, pool, thread, shutdown } from '@threadlyjs/core'
const add = entry<(a: number, b: number) => number>(
  new URL('./worker.mjs', import.meta.url),
  'add@1',
)
const workers = pool({ size: 2, maxQueue: 8 })
try {
  console.log(await thread(add)(1, 2))
  console.log(await workers.run(add, [3, 4], { timeoutMs: 500 }))
  console.log(await workers.run(add, [5, 6], { isolation: 'dedicated' }))
} finally {
  await Promise.all([workers.close(), shutdown()])
}
```

Inline `thread(fn)` and `actor(Class, ...args)` need the [compiler](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/compiler). Each actor owns a separate worker. Call `await handle.dispose()` to drain it. A mailbox accepts 64 calls including the active call. Worker loss invalidates the handle. For static modules, register classes as the second argument to `register` with `{ Counter: { ctor: Counter, methods: ['increment'] } }` and pass `entry<typeof Counter>(url, 'Counter')` to `actor`. Only listed prototype methods are callable.

- Ordinary arguments and results are private copies. [Shared handles](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/memory) stay live, including inside plain objects, arrays, maps and sets. Repeated references in one message resolve to one local view. Ordinary transfers detach at submission, even while queued. A payload containing a graph or a nested shared handle is still snapshotted at submission, but listed originals detach immediately before posting to a compatible worker. Leave them untouched while pending. A full queue or an already-aborted signal rejects before detachment; cancellation or a failed post cannot undo detachment.
- A task can use a `shared()` node for the duration of its call. An actor can retain nodes until disposal. Drain the pool and dispose of actors before calling `await shared.close(root)` on the host.
- Use `task.run(args, { transfer, signal, timeoutMs })` with the default pool. To set your own concurrency limit, use `workers.run(task, args, options)` with a task from `thread()` or a registered entry. Both paths preserve the task's captures. Read `taskSignal()` inside a worker task to cooperate with cancellation.
- Use `task.run(args, { isolation: 'dedicated' })` for fresh module state and worker globals. The same option works with `workers.run` and `workers.batch`. Calls in one batch share a single worker. Dedicated submissions use normal pool capacity and skip pipelining. They still have access to explicitly shared memory and the worker's native APIs.
- Set `pool({ startupTimeoutMs: 30_000 })` for worker modules with slow initialization; it does not extend task deadlines. Inspect `workers.stats()` for active jobs, queued jobs, open workers and retiring slots. Catch `ThreadlyError` and check its `code` to distinguish `QUEUE_FULL` from `POOL_CLOSED`. See [scheduling](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/scheduler).
- `parallel(items, task, { concurrency, signal })` preserves order. Admission stops on abort or failure and active calls drain. The default concurrency is three.
- Experimental `channel(capacity)` and `barrier(parties)` coordinate promises within **one isolate**. Channels apply FIFO backpressure. Zero capacity pairs a sender with a receiver. Closing rejects pending sends and allows buffered values to drain. Aborting a barrier waiter breaks that generation. Neither handle crosses a worker boundary.

## Handle failures by category

Use `error instanceof ThreadlyError` and branch on `error.code` for scheduler or connection failures. An abort rejects with the signal's reason; a deadline rejects with a `DOMException` named `TimeoutError`. A remote exception is reconstructed as a plain `Error` with its original name, not the original subclass. For known memory operations, inspect `error.name` for names such as `BusyError` or `CapacityError`. A name alone does not establish that retry is safe: the task may already have changed state or transferred ownership.

## Small calls and large replies

Use `await workers.batch(add, [[1, 2], [3, 4]])` for one ordered job returning `[3, 7]`. The entire batch shares a message graph and a deadline. An exception stops later calls and rejects the whole job. No previous effects are rolled back. Use separate jobs for independent cancellation or isolated copies.

For independent jobs, `pool({ size: 2, pipeline: true })` allows one additional posted request per worker within the existing queue budget. Handlers still run serially on each worker. See [scheduling](../scheduler) for the failure tradeoff.

For a single binary argument, try `pool({ sharedFrames: true })` and measure it against the default. This experimental option reuses shared request and reply buffers when supported. Each recipient still gets a private copy.

Inside a task, call `transferResult(bytes.buffer)` before returning `bytes` to transfer ownership with the reply. The buffer must be unique in the transfer list and reachable from the result. All its worker views detach on successful send. Ordinary results are cloned. Upgrade both ends together.

## Browser DOM tasks

With [`@threadlyjs/browser`](../browser) and the bundler's `dom` option, an inline
`thread(() => document.title)` reads the live page. Each call acquires its own grant.
A batch shares a single grant across its calls. The host revokes the grant before the
submission promise settles, including on failure or cancellation. Revocation does not mean
the cancelled worker has stopped. The core package has no browser package dependency.
