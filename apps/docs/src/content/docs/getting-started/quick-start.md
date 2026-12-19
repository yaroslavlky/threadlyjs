---
title: Your first worker task
description: Run a TypeScript function on Node.js workers and collect its results in order.
---

Use Node.js 24 and an empty directory. This example computes two sums in workers and prints the results in the order you requested them.

## Create an ESM project

```sh
npm init -y
npm pkg set type=module
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

## Write a task

Save this as `sum.threadly.ts`. The `.threadly.ts` suffix tells the [Node loader](../../integrations/node/) which files to transform.

```ts
import { shutdown, thread } from '@threadlyjs/core'

const sum = thread((values: number[]) => {
  return values.reduce((total, value) => total + value, 0)
})

try {
  const results = await Promise.all([sum([3, 5]), sum([10, 20])])
  console.log(results) // [8, 30]
} finally {
  await shutdown()
}
```

```sh
node --import @threadlyjs/compiler/register sum.threadly.ts
```

## What runs where?

The compiler extracts the function into a worker module. Calling `sum` twice submits two jobs to the default pool. Each worker receives a copy of its array and returns a number. The second job may finish first. `Promise.all` still puts `8` first in the output.

`shutdown()` closes the default pool even if a call fails. In a long-running application, keep the pool open between requests. The [architecture walkthrough](../../architecture/overview/) follows one request from start to finish.

For five numbers, copying and dispatch cost more than addition. Try [parallel()](../../api/parallel/) for larger batches, or [register a module](../registered-workers/) if you want to skip the compiler.

## Run the repository examples

From a checkout with workspace dependencies installed, run the Node demo or start the browser example.

```sh
pnpm build
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec vite examples/vite
```

Both examples compute a sum, three Fibonacci numbers and a counter value in workers. The browser example reports when shared memory is unavailable.
