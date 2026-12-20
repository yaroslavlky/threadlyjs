# @threadlyjs/core

```sh
npm install @threadlyjs/core@next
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
} finally {
  await Promise.all([workers.close(), shutdown()])
}
```

Inline `thread(fn)` and `actor(Class, ...args)` need the [compiler](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/compiler). Each actor owns a separate worker. Call `await handle.dispose()` to drain it. A mailbox accepts 64 calls including the active call. Worker loss invalidates the handle. For static modules, register classes as the second argument to `register` with `{ Counter: { ctor: Counter, methods: ['increment'] } }` and pass `entry<typeof Counter>(url, 'Counter')` to `actor`. Only listed prototype methods are callable.

- Ordinary arguments use structured clone. Pass [shared records and locks](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/memory) directly. Nested handles are rejected. Aliases in one message use the same local view. Independently cloned descriptors can have different buffer identities and cannot safely be merged by ID alone.
- Use `task.run(args, { transfer, signal, timeoutMs })` with the default pool. To set your own concurrency limit, use `workers.run(task, args, options)` with a task from `thread()` or a registered entry. Both paths preserve the task's captures. Read `taskSignal()` inside a worker task to cooperate with cancellation.
- Inspect `workers.stats()` for active jobs, queued jobs, open workers and retiring slots. Catch `ThreadlyError` and check its `code` to distinguish `QUEUE_FULL` from `POOL_CLOSED`. See [scheduling](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/scheduler).
- `parallel(items, task, { concurrency, signal })` preserves order. Admission stops on abort or failure and active calls drain. The default concurrency is three.
- Experimental `channel(capacity)` and `barrier(parties)` coordinate promises within **one isolate**. Channels apply FIFO backpressure. Zero capacity pairs a sender with a receiver. Closing rejects pending sends and allows buffered values to drain. Aborting a barrier waiter breaks that generation. Neither handle crosses a worker boundary.
