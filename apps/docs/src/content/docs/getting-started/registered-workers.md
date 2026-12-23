---
title: Workers without a compiler
description: Use entry() and register() to run a Node.js worker with just @threadlyjs/core.
---

If you already maintain worker files, give each handler a name and use that name to call it from the host. This Node.js example needs only `npm install @threadlyjs/core`. Save both files in the same directory.

## Register the handler

In `worker.mjs`, call `register` once when the module loads.

```js title="worker.mjs"
import { register } from '@threadlyjs/core'

register({
  'sum@1': (values) => values.reduce((total, value) => total + value, 0),
})
```

## Call it from the host

In `main.mjs`, `entry` pairs the worker URL with the registry key. Creating the reference does not start a worker. The first call to `sum` does.

```js title="main.mjs"
import { entry, shutdown, thread } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const sumEntry = entry(source, 'sum@1')
const sum = thread(sumEntry)

try {
  console.log(await sum([3, 5])) // 8
} finally {
  await shutdown()
}
```

Run `node main.mjs`. The worker adds 3 and 5, so the script prints `8`. The worker advertises its keys during startup. Change the key on both sides when the input or output contract changes. This makes incompatible deployments fail with `Unknown task` instead of silently using the old contract.

## Type the entry

In TypeScript, supply the signature on the host. This checks callers at compile time. The runtime checks the key and cannot verify that your signature matches the handler.

```ts
const sumEntry = entry<(values: number[]) => number>(source, 'sum@1')
```

Pass `sumEntry` directly to [pool.run](../api/pool.md) for a deadline, a transfer list or an abort signal. Keep the two files together when deploying.
