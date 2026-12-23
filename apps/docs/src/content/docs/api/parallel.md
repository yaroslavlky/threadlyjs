---
title: parallel()
description: Process a list with limited concurrency and get results in input order.
---

Process a long list without filling the worker queue. `parallel()` limits concurrent calls and returns results in input order.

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

`concurrency: 2` starts `square(2)` and `square(3)` together. As soon as either finishes, `square(4)` can start. The default limit is 3.

## Ordering and cancellation

Pass a [thread()](thread.md) task for worker execution. The pool still limits the number of workers. An ordinary callback runs on the calling thread.

An abort or error stops new calls. `parallel()` waits for active calls to finish, then rejects with the first failure or abort reason. To interrupt active work too, pass the same `signal` to [pool.run()](pool.md) in your callback.

An invalid `concurrency` rejects with `RangeError`. Passing a nonfunction rejects with `TypeError`.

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
