---
title: thread()
---

**Preview · compiler-assisted inline form.** Bind a function to a worker task and infer a promise-returning callable.

```ts
const fib = thread(function fibonacci(n: number): number {
  return n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2)
})
const results = await Promise.all([fib(40), fib(41), fib(42)])
```

## Behavior

Each top-level call schedules one job. The recursive calls stay inside that job. Results retain input order through `Promise.all`. A rejection does not cancel other submissions.

The runtime-only overload accepts an explicit registry handle. Passing an inline function without transformation throws a configuration error.
