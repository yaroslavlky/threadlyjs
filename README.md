# <img src="apps/docs/public/favicon.svg" width="36" alt=""> Threadly

**Run CPU-intensive JavaScript and TypeScript in workers.**

Call a typed function and await the result while the browser or Node.js main thread handles other work. Threadly handles message routing and worker reuse. The bundler plugin turns inline functions into worker modules. Try the [browser order filter](examples/responsiveness) to compare a main-thread calculation, a Web Worker and Threadly.

**Public alpha · [MIT](LICENSE).** Install the same `next` version of each Threadly package. APIs can change between alpha releases.

## Quick start

Add Threadly to the bundler you already use.

```sh
npm install @threadlyjs/core@next
npm install -D @threadlyjs/unplugin@next
```

For Vite, add the plugin alongside your existing plugins in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Put this task in your client entry and run your usual dev or build script. The Vite plugin extracts the callback into a separate worker module. The browser console prints `3700`.

```ts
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

For a Node.js backend, add `threadly()` from `@threadlyjs/unplugin/esbuild` to your build's plugins, emit ESM into an output directory and run the built entry with Node. The same task works there. See the [esbuild configuration](apps/docs/src/content/docs/getting-started/quick-start.md#backend-with-esbuild) or use the [Rollup and Rolldown adapters](apps/docs/src/content/docs/integrations/rollup.md).

## Control a task

Starting with `0.1.0-alpha.1`, call `countOrders.run(['777'], { signal, timeoutMs: 2000 })` for a cancellable search. Use `workers.run(countOrders, ['777'], options)` to route that same task to an explicit [pool](apps/docs/src/content/docs/api/pool.md). Both forms accept a transfer list. A transferred buffer detaches when the scheduler takes ownership, even if the request has to wait.

Try the [photo histogram](examples/exposure) with your own image. It transfers RGBA bytes, runs one analysis at a time and cancels obsolete results when you select another file.

## Design goals

- Use the same typed task interface in browsers and Node.js.
- Bound concurrency, queue length and resource lifetimes.
- Distinguish copied values, transferred buffers and shared memory.
- Support explicit worker modules independently of build-time extraction.
- Reject unsupported closures and unavailable capabilities with actionable errors.

## Architecture

| Package                                     | Responsibility                                                    |
| ------------------------------------------- | ----------------------------------------------------------------- |
| [@threadlyjs/core](packages/core)           | Public API and composition                                        |
| [@threadlyjs/scheduler](packages/scheduler) | Scheduling, RPC, cancellation and lifecycle                       |
| [@threadlyjs/runtime](packages/runtime)     | Capability detection and host-specific worker transports          |
| [@threadlyjs/memory](packages/memory)       | Standalone shared layouts, views and atomics                      |
| [@threadlyjs/compiler](packages/compiler)   | Binding analysis, worker extraction and source maps               |
| [@threadlyjs/react](packages/react)         | Experimental React hooks for tasks, reducers and shared snapshots |
| [@threadlyjs/unplugin](packages/unplugin)   | Worker builds for six bundlers                                    |

[Documentation](apps/docs/src/content/docs/getting-started/installation.md) · [Документация на русском](apps/docs/src/content/docs/ru/getting-started/installation.md) · [Worker lifecycle](packages/scheduler) · [Memory model](packages/memory) · [Roadmap](apps/docs/src/content/docs/project/roadmap.md)

## Compatibility

Node.js 24 and Chrome run the end-to-end examples. The Vite suite also exercises Firefox and WebKit. Browser sharing requires a secure, cross-origin isolated context. Bun and Deno have separate transport tests. See [runtime coverage](packages/runtime) before depending on them. The [shared heap prototype](benchmarks/heap) is isolated from the library.

## Local development

Use Node.js 24.18.1 or later and pnpm 12.25.1 from the root manifest.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps firefox webkit
pnpm build
pnpm exec vite examples/vite
pnpm exec vite examples/react
```

Use `pnpm dev` for [the local documentation](http://localhost:4321/threadlyjs/) on the port Astro reports. Use the production preview to test search.

| Command                              | Purpose                                            |
| ------------------------------------ | -------------------------------------------------- |
| `pnpm dev` or `pnpm docs:dev`        | Start Starlight development                        |
| `pnpm build`                         | Build seven ESM packages and their declarations    |
| `pnpm test`                          | Run Vitest                                         |
| `pnpm lint`                          | Check JavaScript and TypeScript with ESLint        |
| `pnpm typecheck`                     | Check tests, packages and Astro files              |
| `pnpm format` or `pnpm format:check` | Apply or verify Prettier formatting                |
| `pnpm docs:build`                    | Generate static documentation and the search index |
| `pnpm docs:preview`                  | Serve the built site locally                       |

## Contributing

Keep work within its package boundary and include tests for observable behavior. Read [CONTRIBUTING.md](CONTRIBUTING.md) for validation, repository workflow and GitHub Pages setup.
