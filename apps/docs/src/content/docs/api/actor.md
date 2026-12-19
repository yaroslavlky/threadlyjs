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
