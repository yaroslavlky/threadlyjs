---
title: actor()
description: Create a class instance in a dedicated worker and call its methods in order.
---

**Experimental.** Construct a registered class remotely and receive an asynchronous method proxy.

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

This inline class requires a build step. The worker keeps the instance, checks method names and calls each method with its original receiver. Direct property access is excluded. The names `then` and `dispose` are reserved.

## Capacity and cleanup

The mailbox accepts 64 calls including the active method. `dispose()` stops new calls and waits up to five seconds for accepted ones. If the worker exits, create a new actor and restore its state from your own data. `shutdown()` only closes the default task pool.

The constructor arguments and method arguments use the [worker data rules](../../guide/data/). An inline class without the transform throws `TypeError` synchronously. A registered class uses `entry<typeof Class>(source, key)` with the allowlist from [register()](../register/). A full mailbox or disposed instance rejects new calls with `Error`. Method exceptions reject the corresponding promise. There is no per-call cancellation option.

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
