---
title: thread()
---

**Planned · compiler-assisted inline form.** Bind a function to a worker task and infer a promise-returning callable.

```ts
const fib = thread(function fibonacci(n: number): number {
  return n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2)
})
const results = await Promise.all([fib(40), fib(41), fib(42)])
```

## Behavior

Each top-level call would schedule one job. The recursive calls stay inside that job. Results retain input order through `Promise.all`. A rejection does not cancel other submissions.

The runtime-only overload would accept an explicit registry handle. Passing an inline function without transformation should produce a configuration error.
