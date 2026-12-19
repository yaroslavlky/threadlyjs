---
title: Quick start
---

## Write a task

[Install the core and compiler packages](../installation/) and save this as `sum.threadly.ts`. Run it with `node --import @threadlyjs/compiler/register sum.threadly.ts`.

```ts
import { thread, shutdown } from '@threadlyjs/core'

const calculate = thread((a: number, b: number) => a + b)
try {
  console.log(await calculate(10, 20)) // 30
} finally {
  await shutdown()
}
```

The compiler emits a separate worker entry. For a small sum the dispatch cost outweighs the arithmetic. Use CPU-intensive work to evaluate [worker pools](../../concepts/worker-pools/).

## Run the repository examples

From a checkout with the workspace dependencies installed, run the Node demo or start the browser example.

```sh
pnpm build
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec vite examples/vite
```

Both examples compute a sum, three Fibonacci numbers and a counter value in workers. The browser example reports when shared memory is unavailable.
