---
title: thread()
description: Call a typed task on the default worker pool and close it with shutdown().
---

Bind a function to a worker task and infer a promise-returning callable.

```ts
import { thread } from '@threadlyjs/core'

const fib = thread(function fibonacci(n: number): number {
  return n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2)
})
const results = await Promise.all([fib(40), fib(41), fib(42)])
```

## Behavior

Each top-level call schedules one job. The recursive calls stay inside that job. Results retain input order through `Promise.all`. A rejection does not cancel other submissions.

The runtime-only overload accepts an explicit registry handle. Passing an inline function without transformation throws a configuration error.

## Lifetime

All calls made through `thread` share the default pool in this module instance. Call `await shutdown()` from `@threadlyjs/core` when the application finishes. A later call can start a fresh pool. To set a deadline or move a buffer, use a [registered entry](../../getting-started/registered-workers/) with [pool()](../pool/).
