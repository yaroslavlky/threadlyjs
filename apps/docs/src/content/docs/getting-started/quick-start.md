---
title: 'Node.js'
---

Move a scan for matching order IDs into a worker. You will pass it a query, get a count and close the pool on exit.

In a directory for the example, use Node.js 24, then install the runtime and compiler.

```sh
npm init -y
npm pkg set type=module
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

Save the following as `orders.threadly.ts`. The loader transforms files with the `.threadly.ts` suffix. The worker generates IDs locally, so only the query and count cross the boundary.

```ts title="orders.threadly.ts"
import { shutdown, thread } from '@threadlyjs/core'

const countOrders = thread((query: string) => {
  let matches = 0

  for (let id = 1; id <= 1_000_000; id++) {
    if (String(id).includes(query)) matches++
  }

  return matches
})

try {
  console.log(await countOrders('777')) // 3700
} finally {
  await shutdown()
}
```

```sh
node --import @threadlyjs/compiler/register orders.threadly.ts
```

The first call starts a worker. Further calls can reuse it. Keep a worker pool around for a service and [close it during shutdown](../../api/shutdown/). For deployment, see [ahead-of-time compilation](../../integrations/node/). If the runtime reports that inline tasks require the compiler, check the filename and the loader flag.
