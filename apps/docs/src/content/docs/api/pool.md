---
title: pool()
description: Set queue limits, pass an AbortSignal and move an ArrayBuffer into a worker.
---

Create a pool to give a workload its own workers and queue. Save this file beside the [registered sum worker](../getting-started/registered-workers.md) and run `node pool.mts` on Node.js 24.

```ts title="pool.mts"
import { entry, pool, ThreadlyError } from '@threadlyjs/core'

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
} catch (error) {
  if (!(error instanceof ThreadlyError) || error.code !== 'QUEUE_FULL') throw error
  console.log('Busy. The caller still owns', bytes.byteLength, 'bytes.')
} finally {
  await workers.close()
}
```

## Short tasks

**Group calls with `batch()`.** `await workers.batch(sum, [[Uint8Array.of(1, 2)], [Uint8Array.of(4)]])` returns `[3, 4]`. One worker runs the calls in order with one slot, signal and deadline. Repeated references in arguments, captures or results can point to the same object across calls. The first exception stops the batch. Earlier effects remain, but the caller gets no partial results.

**Send the next call early with `pipeline: true`.** When all workers are busy, a worker can receive one more call from the same module. It still runs one at a time. Neither call can have a signal or deadline. Both count toward `active` and `size + maxQueue`. If the worker exits, both can fail without a retry.

## Run options

Pass a [thread()](thread.md) task or an [entry()](entry.md) reference to `workers.run(task, args, options)`. This call uses only the chosen pool. Use `task.run(args, options)` for the same controls on the default pool.

- `isolation: 'dedicated'` starts a fresh worker for one `run` or an entire `batch`. The pool retires it after the job. The worker counts toward the pool size and skips pipelining. By default the pool reuses workers.
- `timeoutMs` sets a deadline from submission, including the snapshot and queue time. By default there is no deadline.
- `signal` accepts an `AbortSignal`. A running task can read [taskSignal()](task-signal.md) to cooperate with cancellation.
- `transfer` lists distinct `ArrayBuffer` objects reachable from the arguments. The example moves the entire backing buffer at submission. The original view becomes empty even if the job is later cancelled. With a graph or nested shared handle, bytes are still snapshotted at submission, but originals detach just before posting to a compatible worker. Rejection before detachment (for example, an incompatible worker) leaves the originals attached. A post that fails after detachment cannot restore them.

## Diagnostics

Read `workers.stats()` to see where work is waiting.

- `active` counts assigned jobs, including startup and cooperative cancellation.
- `queued` counts jobs waiting for a slot.
- `workers` counts open connections, including idle ones.
- `retiring` counts slots waiting for termination or a restart delay.

During a module switch a slot can count toward both `active` and `retiring`. The snapshot can go stale immediately, so handle `QUEUE_FULL` when you submit work.

## Closing the pool

`close()` refuses new jobs and gives accepted jobs 5 seconds to finish. Set a different limit with `close(timeoutMs)`. At the deadline the pool cancels remaining jobs with `ThreadlyError: Pool shutdown timed out`.

Repeated calls return the original promise. An invalid initial timeout throws `RangeError` synchronously. Use [shutdown()](shutdown.md) for the default pool.

## Pool options

Experimental `pool({ sharedFrames: true })` allows compatible peers to reuse shared buffers for a single `ArrayBuffer` or full `Uint8Array` argument without captures, or for a binary reply. The current size range is 16 KiB to 1 MiB. The receiver gets a private copy. Other payloads and runtimes without shared memory keep native messaging. Explicit transfers take priority. This option is off by default. Measure it with your own payload sizes.

| Option             | Default                                    | Effect                                                                  |
| ------------------ | ------------------------------------------ | ----------------------------------------------------------------------- |
| `size`             | Host parallelism minus one, clamped to 1–4 | Maximum workers. Set an integer from 1 to 1,024.                        |
| `maxQueue`         | `2 * size`                                 | Extra places for waiting jobs. Use 0 to reject excess work immediately. |
| `idleMs`           | 1,000 ms                                   | Time an idle worker can stay alive for reuse.                           |
| `startupTimeoutMs` | 10,000 ms                                  | Maximum time for each worker to announce its registry.                  |
| `pipeline`         | `false`                                    | Allow one additional posted call per busy worker.                       |
| `sharedFrames`     | `false`                                    | Experimental shared buffers for private binary values.                  |

With `size: 2, maxQueue: 1`, two jobs can occupy workers and one can wait. If all three are outstanding, the fourth rejects with `ThreadlyError: Worker queue is full`. For long lists, bound submissions with [parallel()](parallel.md).

## Methods and call options

| API                            | Contract                                                      |
| ------------------------------ | ------------------------------------------------------------- |
| `run(task, args, options?)`    | One promise for one call.                                     |
| `batch(task, calls, options?)` | One job, one deadline, ordered results.                       |
| `signal`                       | Optional AbortSignal. Rejects with its reason.                |
| `timeoutMs`                    | 1 to 2³¹ − 1 ms from submission. No deadline by default.      |
| `transfer`                     | Distinct reachable ArrayBuffers. Empty by default.            |
| `stats()`                      | Instantaneous counts of active, queued, workers and retiring. |
| `close(timeoutMs?)`            | Drain and terminate. Default 5,000 ms.                        |

## Errors

A non-boolean `pipeline` or `sharedFrames` throws `TypeError`. Invalid numeric limits throw `RangeError`. `size` and `maxQueue` are safe integers, with `maxQueue` at most `Number.MAX_SAFE_INTEGER - size`. `idleMs` and the close timeout are integers from 0 to 2³¹ − 1 ms. `startupTimeoutMs` and `timeoutMs` for a task are integers from 1 to 2³¹ − 1 ms. The startup limit does not extend task deadlines.

An abort rejects with the signal's reason. An already-aborted signal leaves buffers attached. Deadlines produce a `DOMException` named `TimeoutError`. Invalid or unreachable transfer entries reject with `TypeError`. [Cancellation](../guide/cancellation.md) cannot return a detached buffer.

A task exception comes back as a plain `Error` with its original name and message, not its original subclass. For known memory operations, check `error.name` for `BusyError` or `CapacityError` without parsing the message. The name alone does not tell you whether it is safe to retry: earlier effects may remain.

Scheduler and connection failures use `ThreadlyError` from `@threadlyjs/core`. Its `code` has type `ThreadlyErrorCode`.

| Code                           | Condition                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `QUEUE_FULL`                   | Capacity exhausted before transfer. The caller still owns the buffer.                              |
| `POOL_CLOSED`                  | Shutdown has started.                                                                              |
| `SHUTDOWN_TIMEOUT`             | Accepted work exceeded the drain deadline.                                                         |
| `WORKER_FAILED`                | The transport reported a failure. Inspect `cause`. No automatic replay.                            |
| `RECOVERY_EXHAUSTED`           | Repeated failures rejected the waiting jobs for the affected module.                               |
| `STARTUP_TIMEOUT`              | The worker failed to send its registry within the pool’s startup timeout (ten seconds by default). |
| `UNKNOWN_TASK`                 | The registry lacks this key. Check deployed module versions.                                       |
| `INVALID_PROTOCOL`             | A worker response is invalid, or the worker lacks a required codec.                                |
| `WORKER_BUSY`, `WORKER_CLOSED` | A direct `Connection` call found the connection busy or closed.                                    |

## TypeScript

```ts
function pool(options?: PoolOptions): Pool

type Pool = {
  run<F extends (...args: never[]) => unknown>(
    task: Entry<F> | Task<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>
  batch<F extends (...args: never[]) => unknown>(
    task: Entry<F> | Task<F>,
    calls: readonly Parameters<F>[],
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>[]>
  stats(): PoolStats
  close: (timeoutMs?: number) => Promise<void>
}

interface PoolStats {
  readonly active: number
  readonly queued: number
  readonly workers: number
  readonly retiring: number
}

interface PoolOptions {
  size?: number
  maxQueue?: number
  idleMs?: number
  startupTimeoutMs?: number
  pipeline?: boolean
  sharedFrames?: boolean
}

interface RunOptions {
  isolation?: 'dedicated'
  signal?: AbortSignal
  timeoutMs?: number
  transfer?: ArrayBuffer[]
}
```
