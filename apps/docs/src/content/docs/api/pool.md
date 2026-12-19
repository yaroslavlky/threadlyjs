---
title: pool()
description: Set queue limits, pass an AbortSignal and move an ArrayBuffer into a worker.
---

```ts
function pool(options?: PoolOptions): Pool

type Pool = {
  run<F extends (...args: never[]) => unknown>(
    task: Entry<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>
  close: (timeoutMs?: number) => Promise<void>
}

interface PoolOptions {
  size?: number
  maxQueue?: number
  idleMs?: number
}

interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  transfer?: ArrayBuffer[]
}
```

A pool owns its workers and queue. This example uses the [registered sum worker](../../getting-started/registered-workers/) from `worker.mjs`. Save the caller as `pool.mts` and run `node pool.mts` on Node.js 24.

```ts title="pool.mts"
import { entry, pool } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const sum = entry<(values: Uint8Array) => number>(source, 'sum@1')
const workers = pool({ size: 2, maxQueue: 8 })
const bytes = new Uint8Array([3, 5])

try {
  const result = await workers.run(sum, [bytes], {
    timeoutMs: 2000,
    transfer: [bytes.buffer],
  })
  console.log(result, bytes.byteLength) // 8 0
} finally {
  await workers.close()
}
```

## Pool options

| Option     | Default                                    | Effect                                                                  |
| ---------- | ------------------------------------------ | ----------------------------------------------------------------------- |
| `size`     | Host parallelism minus one, clamped to 1–4 | Maximum workers. Set an integer from 1 to 1,024.                        |
| `maxQueue` | `2 * size`                                 | Extra places for waiting jobs. Use 0 to reject excess work immediately. |
| `idleMs`   | 1,000 ms                                   | Time an idle worker can stay alive for reuse.                           |

With `size: 2, maxQueue: 1`, two jobs can occupy workers and one can wait. If all three are outstanding, the fourth rejects with `Error: Worker queue is full`. For long lists, bound submissions with [parallel()](../parallel/).

## Run options

`workers.run(entry, args, options)` accepts a registered entry. The callable returned by `thread()` already uses the default pool.

- `timeoutMs` sets a deadline from submission, including the snapshot and queue time. By default there is no deadline.
- `signal` accepts an `AbortSignal`. A running task can read [taskSignal()](../task-signal/) to cooperate with cancellation.
- `transfer` lists distinct `ArrayBuffer` objects reachable from the arguments. The example moves the entire backing buffer at submission. The original view becomes empty even if the job is later cancelled.

## Closing the pool

`close()` stops admission and drains accepted work for up to 5,000 ms. Pass a different timeout in milliseconds to `close(timeoutMs)`. Jobs remaining at the deadline are cancelled. Their promises reject with `Error: Pool shutdown timed out`. Repeated calls share the original close promise and an invalid initial timeout throws `RangeError` synchronously. Use [shutdown()](../shutdown/) separately for the default pool.

## Errors

An invalid option throws `RangeError` at construction. `size` and `maxQueue` are safe integers, with `maxQueue` at most `Number.MAX_SAFE_INTEGER - size`. `idleMs` and the close timeout are integers from 0 to 2³¹ − 1 ms. `timeoutMs` for a task is an integer from 1 to 2³¹ − 1 ms.

`run()` rejects with the abort signal's reason, a `DOMException` named `TimeoutError` on deadline, or `Error` for conditions such as `Worker queue is full` and `Pool is closed`. Invalid or unreachable transfer entries reject with `TypeError`. A task exception comes back as an `Error` with its original name and message. A worker crash rejects the active call without replaying it. See [cancellation and deadlines](../../guide/cancellation/).
