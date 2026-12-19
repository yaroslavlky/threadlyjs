---
title: actor()
---

**Experimental · Phase 7.** Construct a registered class remotely and receive an asynchronous method proxy.

```ts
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

This inline class would require a build step. The worker keeps the instance, checks method names and calls each method with its original receiver. Direct property access is excluded. The names `then` and `dispose` are reserved.
