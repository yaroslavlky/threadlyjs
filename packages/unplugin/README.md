# unplugin-threadly

Extracts inline `thread()` tasks and supported `actor()` classes into worker entries. Import the adapter for your bundler to load only its TypeScript declarations.

```ts
import { defineConfig } from 'vite'
import threadly from 'unplugin-threadly/vite'

export default defineConfig({ plugins: [threadly()] })
```

| Adapter import               | Worker output                                                   |
| ---------------------------- | --------------------------------------------------------------- |
| `unplugin-threadly/vite`     | Browser worker asset in dev and production                      |
| `unplugin-threadly/rollup`   | Separate ESM chunk                                              |
| `unplugin-threadly/rolldown` | Separate ESM chunk                                              |
| `unplugin-threadly/esbuild`  | File asset for bundled builds with `format: 'esm'` and `outdir` |
| `unplugin-threadly/webpack`  | Browser worker chunk via Webpack 5's native worker handling     |
| `unplugin-threadly/rspack`   | Browser worker chunk via Rspack 2's native worker handling      |

For configurations that use multiple bundlers, the package root exports the corresponding `.vite()`, `.rollup()`, `.rolldown()`, `.esbuild()`, `.webpack()` and `.rspack()` factories with their native types.

Webpack and Rspack use the default worker loader and apply `output.workerPublicPath` to generated workers when configured. Watch mode tracks the task source and its worker imports. Use your bundler's TypeScript loader for TypeScript sources.

## Browser isolation

Opt in on Vite's development and preview servers when using shared memory.

```ts
import threadly from 'unplugin-threadly/vite'

export default { plugins: [threadly({ crossOriginIsolation: true })] }
```

The equivalent root factory is `threadly.vite({ crossOriginIsolation: true })`. The option defaults to false. It leaves unrelated headers alone. Check third-party resources, embeds and sign-in popups when enabling these policies.

A static build cannot set HTTP headers. Configure these on the deployed server or CDN over HTTPS.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## Bun build experiment

From the repository root, run `pnpm build` and `bun tests/integrations/unplugin-bun.mjs`. On Bun 1.3.11 the fixture runs Unplugin's transform and load hooks, emits the bundled worker through Bun's `file` loader, then executes the ESM output with a Node worker. The Bun build API has `onResolve`, `onLoad`, `onStart` and `onEnd`, and the fixture reports that it lacks `emitFile` and `addWatchFile`. An in-process worker build from `onLoad` stalled on this Bun version. The fixture invokes the Bun CLI in a separate process for that step. This experiment covers Bun's build hooks for a Node target.
