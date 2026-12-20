---
title: parallel()
description: Process a list with limited concurrency and get results in input order.
---

Limit how many inputs are processed at once.

```ts
import { parallel, shutdown, thread } from '@threadlyjs/core'

const square = thread((n: number) => n * n)
try {
  const values = await parallel([2, 3, 4], square, { concurrency: 2 })
  console.log(values) // [4, 9, 16]
} finally {
  await shutdown()
}
```

## How it works

Use `parallel(items, task, options)` when you have more items than the pool can accept at once. It starts at most `concurrency` calls at a time (default 3). Pass a function created with [thread()](../thread/) to run the work in workers. An ordinary callback runs on the caller's thread.

## Ordering and cancellation

Here the first two calls start together. When either finishes, the third can start. The result array follows the original input order. The pool still controls how many workers actually run.

Pass `signal` to stop admitting items. On abort or failure, `parallel` waits for active calls to settle before it rejects. To interrupt a running worker too, pass the same signal to [pool.run](../pool/) in your callback.

`concurrency` must be a positive safe integer. Invalid limits reject with `RangeError`, and a nonfunction callback rejects with `TypeError`. The first observed failure or abort reason is used after active calls settle.

## API details

| API                 | Contract                                                                   |
| ------------------- | -------------------------------------------------------------------------- |
| `items`             | Input list. Results follow this order.                                     |
| `task`              | Function called once per admitted item. Use thread() for worker execution. |
| `concurrency`       | Positive safe integer. Default 3.                                          |
| `signal`            | Optional AbortSignal stops new calls.                                      |
| `Promise<Result[]>` | Resolves in input order or rejects after active calls settle.              |

## TypeScript

```ts
interface ParallelOptions {
  concurrency?: number
  signal?: AbortSignal
}

function parallel<T, Result>(
  items: readonly T[],
  task: (item: T) => Result,
  options?: ParallelOptions,
): Promise<Awaited<Result>[]>
```
