---
title: Quick start with a bundler
description: Search a million order IDs in a worker using Vite or esbuild.
---

How many order IDs from 1 to 1,000,000 contain `777`? A worker can count them while the page or server keeps responding. Try it in an existing Vite or esbuild project.

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/unplugin
```

Choose **one** configuration below. Both use the same [task](#run-a-worker-task). For a standalone script, use the [Node.js loader](../integrations/node.md).

## Frontend with Vite

Add `threadly()` alongside your existing plugins. If `package.json` omits `"type": "module"`, name the config `vite.config.mts`.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

## Backend with esbuild

For Node.js 24, emit ESM into a directory so the worker lands beside the main module. Keep `@threadlyjs/core` available at runtime.

```js title="build.mjs"
import { build } from 'esbuild'
import threadly from '@threadlyjs/unplugin/esbuild'

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  external: ['@threadlyjs/core'],
  plugins: [threadly()],
})
```

## Run a worker task

Save this as `src/main.ts`. The plugin extracts the function into a worker module at build time. The worker generates the IDs, so only the query and the count travel between threads.

```ts title="main.ts"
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

- **Vite** — Start your development server and open the browser console. When deploying, include the worker assets from the build.
- **esbuild** — Run `node build.mjs`, then `node dist/main.mjs`. Deploy the entire output directory with its runtime dependencies.

Both print **3700**. This example exits after one search. In a search box, reuse `countOrders` on each edit and call [shutdown()](../api/shutdown.md) only when the application is finished with the default pool.

Next, [cancel an outdated search](../guide/cancellation.md) or [see how the pool handles more calls](concepts.md).
