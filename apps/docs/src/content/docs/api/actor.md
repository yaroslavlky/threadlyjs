---
title: actor()
description: Create a class instance in a dedicated worker and call its methods in order.
---

**Experimental.** Use an actor when several calls need the same state. The worker creates one `Counter` and runs its methods in order.

```ts
import { actor } from '@threadlyjs/core'

class Counter {
  private value = 0
  increment() {
    return ++this.value
  }
}

const counter = await actor(Counter)
try {
  await counter.increment()
} finally {
  await counter.dispose()
}
```

## Method calls

The proxy exposes asynchronous methods. Read state through a method. Direct property access is unavailable, and `then` and `dispose` are reserved. Each method runs with the original instance as `this`.

## Capacity and cleanup

An actor accepts up to 64 calls, including the running method. `dispose()` stops new calls and waits up to 5 seconds for accepted ones. Call it in `finally`. `shutdown()` only closes the default task pool.

If the worker exits, create a new actor and restore its state from your own data.

- Inline classes require the compiler. Without it, `actor()` throws `TypeError` synchronously. For a registered class, use `entry<typeof Class>(source, key)` and list allowed methods in [register()](register.md).
- Constructor and method arguments follow the [worker data rules](../guide/data.md).
- A full or closed mailbox rejects calls with `Error`. A method exception rejects just that call. Individual calls cannot be cancelled.

## API details

| API                | Contract                                                                         |
| ------------------ | -------------------------------------------------------------------------------- |
| `target`           | Inline class or registered constructor.                                          |
| `...args`          | Arguments copied at construction.                                                |
| `await actor(...)` | Remote handle to one instance in a dedicated worker.                             |
| `method(...args)`  | Promise for a method result. Up to 64 calls in order, including the active call. |
| `dispose()`        | Stop admission and drain for up to 5 seconds.                                    |

## TypeScript

```ts
type Constructor = new (...args: never[]) => object
type Callable = (...args: never[]) => unknown

type Remote<T> = {
  readonly [K in keyof T as T[K] extends Callable ? K & string : never]: T[K] extends (
    ...args: infer Args
  ) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never
} & { dispose(): Promise<void> }

function actor<C extends Constructor>(
  target: C | Entry<C>,
  ...args: ConstructorParameters<C>
): Promise<Remote<InstanceType<C>>>
```
