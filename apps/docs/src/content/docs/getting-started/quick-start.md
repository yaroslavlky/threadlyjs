---
title: Quick start
---

After [repository setup](../installation/), run the Node demo or start the browser example from the workspace root.

```sh
pnpm build
node --import @threadly/compiler/register examples/node/demo.threadly.ts
pnpm exec vite examples/vite
```

Both examples compute a sum, three Fibonacci numbers and a counter value in workers. The browser example reports when shared memory is unavailable.

## Write a task

Save this as `sum.threadly.ts` in the checkout. Run it with `node --import @threadly/compiler/register sum.threadly.ts`.

```ts
import { thread, shutdown } from 'threadly'

const calculate = thread((a: number, b: number) => a + b)
try {
  console.log(await calculate(10, 20)) // 30
} finally {
  await shutdown()
}
```

The compiler emits a separate worker entry. For a small sum the dispatch cost outweighs the arithmetic. Use CPU-intensive work to evaluate [worker pools](../../concepts/worker-pools/).
