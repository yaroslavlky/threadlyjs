---
title: Quick start with a bundler
description: Add Threadly to an existing Vite or esbuild project and run a task in a worker.
---

Add Threadly to the bundler your project already uses. Its plugin extracts the function passed to `thread()` into a separate worker module and makes the calling code load it at runtime.

```sh
npm install @threadlyjs/core@next
npm install -D @threadlyjs/unplugin@next
```

## Frontend with Vite

Add the adapter to your existing `vite.config.ts`, alongside your other plugins.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Use the task below in your client entry, such as `src/main.ts`. Run your usual development or build script. Open the app and check the browser console for `3700`. Keep the emitted worker assets with the rest of the site when deploying.

## Backend with esbuild

Add the esbuild adapter to your existing build. For a Node.js 24 target, use ESM and an output directory so esbuild can emit the worker beside the host. This example leaves `@threadlyjs/core` as a runtime dependency.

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

Save the task as `src/main.ts`. Run the usual build, or `node build.mjs` with this configuration. Run `node dist/main.mjs` and expect `3700`. Deploy the output directory together with its runtime dependencies. See the [Rollup and Rolldown adapters](../../integrations/rollup/) if you use either of those bundlers.

## Run a worker task

The worker generates order IDs locally. Only the search string and the count cross the worker boundary. This one-shot example closes the default pool after the result. In a long-lived app, keep using the task and call [shutdown()](../../api/shutdown/) when its owner shuts down.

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

For a one-off script, see [running directly in Node.js without a bundler](../../integrations/node/).
