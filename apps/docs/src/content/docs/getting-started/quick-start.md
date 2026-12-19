---
title: Quick start
---

**Proposed API.** This walkthrough illustrates the design. It cannot run in the current checkout.

```ts
import { thread } from 'threadly'

const calculate = thread((a: number, b: number) => a + b)
const result = await calculate(10, 20)
```

## What would happen

The compiler would move the function into a worker module. Calling `calculate` would submit two numbers and return a promise. A worker would run the function and send back 30.

The arithmetic is intentionally small. Real tasks need enough independent computation to justify dispatch costs. Without a compiler, the proposed entry point takes a registered module handle.

Read about [threads](../../concepts/threads/) and [worker pools](../../concepts/worker-pools/) before adding shared state.
