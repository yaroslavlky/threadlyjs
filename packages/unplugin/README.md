# @threadlyjs/unplugin

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/unplugin
```

Extracts inline `thread()` tasks and supported `actor()` classes into worker entries. Import the adapter for your bundler to load only its TypeScript declarations.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

| Adapter import                  | Worker output                                                   |
| ------------------------------- | --------------------------------------------------------------- |
| `@threadlyjs/unplugin/vite`     | Browser worker asset in dev and production                      |
| `@threadlyjs/unplugin/rollup`   | Separate ESM chunk                                              |
| `@threadlyjs/unplugin/rolldown` | Separate ESM chunk                                              |
| `@threadlyjs/unplugin/esbuild`  | File asset for bundled builds with `format: 'esm'` and `outdir` |
| `@threadlyjs/unplugin/webpack`  | Browser worker chunk via Webpack 5's native worker handling     |
| `@threadlyjs/unplugin/rspack`   | Browser worker chunk via Rspack 2's native worker handling      |

For configurations that use multiple bundlers, the package root exports the corresponding `.vite()`, `.rollup()`, `.rolldown()`, `.esbuild()`, `.webpack()` and `.rspack()` factories with their native types.

Webpack and Rspack use the default worker loader and apply `output.workerPublicPath` to generated workers when configured. Watch mode tracks the task source and its worker imports. Use your bundler's TypeScript loader for TypeScript sources.

## DOM access in inline tasks

All six adapters accept the experimental `dom` option. It defaults to `false`. Install `@threadlyjs/browser` at the same version as `@threadlyjs/core` and enable cross-origin isolation on the page. In Vite, configure both options independently.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({
  plugins: [threadly({ dom: true, crossOriginIsolation: true })],
})
```

```ts
// client.ts
import { thread } from '@threadlyjs/core'

const readPage = thread(() => ({
  title: document.title,
  buttons: document.querySelectorAll('button').length,
}))

console.log(await readPage())
```

With `dom: true`, free `document` and `window` references in inline tasks use a read-only proxy. The page resolves members and checks permissions at runtime. Keep synchronous DOM work small and return cloneable values. The worker receives access for the duration of a job, including a batch.

An options object also defaults to `mode: 'proxy'`. Set `dom: { mode: 'facade' }` for the limited API with compile-time diagnostics for unsupported direct members. The facade supports `document.querySelector` and omits `document.querySelectorAll`.

Use `dom: { allowWrites: true, maxElements: 32 }` to permit DOM writes and limit retained page objects per job. The default limit is 1,024. The separate `storage` and `cookies` flags grant read and write access to page storage and script-visible cookies. All three permissions default to false. Enable them only for trusted tasks. For events, script loading and analytics forwarding, use a [dedicated browser session](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser).

Keep DOM tasks in client modules. Vite SSR and explicit Node targets in esbuild, Rolldown, Webpack and Rspack keep the usual worker binding checks. Rollup has no platform setting, so enable `dom` only in its browser configuration.

## Browser isolation

Opt in on Vite's development and preview servers when using shared memory.

```ts
import threadly from '@threadlyjs/unplugin/vite'

export default { plugins: [threadly({ crossOriginIsolation: true })] }
```

The equivalent root factory is `threadly.vite({ crossOriginIsolation: true })`. The option defaults to false. It leaves unrelated headers alone. Check third-party resources, embeds and sign-in popups when enabling these policies.

A static build cannot set HTTP headers. Configure these on the deployed server or CDN over HTTPS. Include them on conditional responses (304) for worker assets. WebKit checks the embedding policy again when starting another worker with the same URL.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Bun build experiment

From the repository root, run `pnpm build` and `bun tests/integrations/unplugin-bun.mjs`. On Bun 1.3.11 the fixture runs Unplugin's transform and load hooks, emits the bundled worker through Bun's `file` loader, then executes the ESM output with a Node worker. The Bun build API has `onResolve`, `onLoad`, `onStart` and `onEnd`, and the fixture reports that it lacks `emitFile` and `addWatchFile`. An in-process worker build from `onLoad` stalled on this Bun version. The fixture invokes the Bun CLI in a separate process for that step. This experiment covers Bun's build hooks for a Node target.
