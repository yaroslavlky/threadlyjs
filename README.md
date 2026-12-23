# <img src="apps/docs/public/favicon.svg" width="36" alt=""> Threadly

[![CI](https://github.com/yaroslavlky/threadlyjs/actions/workflows/ci.yml/badge.svg)](https://github.com/yaroslavlky/threadlyjs/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@threadlyjs/core)](https://www.npmjs.com/package/@threadlyjs/core)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Run CPU-intensive JavaScript and TypeScript in browser and Node.js workers.** Call a typed function and await its result while the page responds to input or the server handles requests.

[Playground](https://yaroslavlky.github.io/threadlyjs-playground/) · [Try the live order search](https://yaroslavlky.github.io/threadlyjs/) · [Concepts](apps/docs/src/content/docs/getting-started/concepts.md) · [Architecture](apps/docs/src/content/docs/architecture/overview.md) · [Документация](https://yaroslavlky.github.io/threadlyjs/ru/)

```ts
import { thread, shutdown } from '@threadlyjs/core'

const square = thread((n: number) => n * n)
try {
  console.log(await square(12)) // 144
} finally {
  await shutdown()
}
```

The [build plugin](#quick-start) generates the worker module and routes replies to the right promise. A [registered worker](apps/docs/src/content/docs/getting-started/registered-workers.md) works without the transform.

- **Limit concurrency.** Reuse workers and bound the queue. Cancel outdated jobs and set deadlines that include waiting time.
- **Choose who owns the bytes.** Clone arguments, transfer large buffers or share a record across workers.
- **Keep application code typed.** Use the same task signature in a browser UI and a Node.js service. Unsupported captures produce build diagnostics.

Install matching versions of the Threadly packages from the [same release](https://github.com/yaroslavlky/threadlyjs/releases). Upgrade the host, worker and compiler together.

## When to use Threadly

| Tool                                                   | A good fit when you want to…                                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Native workers                                         | Control the protocol, worker entry points and lifetime directly.                                                |
| [Comlink](https://github.com/GoogleChromeLabs/comlink) | Expose a browser worker object through a proxy.                                                                 |
| [Piscina](https://piscinajs.dev/)                      | Manage a pool of Node.js workers with a configurable queue.                                                     |
| Threadly                                               | Move functions to workers across browser and Node builds with bounded scheduling and explicit memory ownership. |

For a single browser request, compare [the message handlers and the typed call](apps/docs/src/content/docs/integrations/vite.md#compare-the-worker-interfaces). For a real workload, the [documentation preview benchmark](apps/docs/src/content/docs/guide/performance.md#nodejs) highlighted 644 modules while serving an HTTP request.

| Implementation      | Preview during build | Full build | Adapter lines |
| ------------------- | -------------------: | ---------: | ------------: |
| Main thread         |           2,124.5 ms | 2,066.5 ms |             4 |
| Node worker_threads |              28.6 ms |   954.0 ms |            29 |
| Threadly            |              37.4 ms |   915.6 ms |             8 |
| Piscina             |              25.7 ms |   893.1 ms |            11 |

Medians from 12 rounds on one shared Linux EPYC 9V74 VM with Node.js 24 and four workers per pool. The client made one request at the start of each build. Counts exclude build configuration and generated code. For small jobs, startup and cloning can dominate. [Raw measurements](benchmarks/results/c6eea0d.json) · [Reproduce the comparison](benchmarks/README.md#application-workloads)

[Refreshed runtime and dispatch benchmarks](benchmarks/README.md) · [Jimp before/after measurements](https://github.com/yaroslavlky/jimp-threadlyjs/blob/main/integrations/threadly/FOLLOWUP-RESULTS.md)

## Quick start

Add Threadly to the bundler you already use.

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/unplugin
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

Call `countOrders.run(['777'], { signal, timeoutMs: 2000 })` for a cancellable search. Use `workers.run(countOrders, ['777'], options)` to route that same task to an explicit [pool](apps/docs/src/content/docs/api/pool.md). Both forms accept a transfer list. A transferred buffer detaches when the scheduler takes ownership, even if the request has to wait.

Use `countOrders.run(['777'], { isolation: 'dedicated' })` for a fresh worker that the pool retires after one job.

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
| [@threadlyjs/browser](packages/browser)     | DOM access in tasks and actors, page events and module loading    |
| [@threadlyjs/compiler](packages/compiler)   | Binding analysis, worker extraction and source maps               |
| [@threadlyjs/react](packages/react)         | Experimental React hooks for tasks, reducers and shared snapshots |
| [@threadlyjs/unplugin](packages/unplugin)   | Worker builds for six bundlers                                    |

[Documentation](apps/docs/src/content/docs/getting-started/installation.md) · [Документация на русском](apps/docs/src/content/docs/ru/getting-started/installation.md) · [Worker lifecycle](packages/scheduler) · [Memory model](packages/memory) · [Roadmap](apps/docs/src/content/docs/project/roadmap.md)

The [browser package](packages/browser) gives trusted workers a [dynamic DOM proxy](packages/browser#dynamic-dom-proxy) on cross-origin isolated pages. It supports nested objects, collections and optional writes. Enable [automatic DOM access](packages/browser#automatic-dom-access-in-thread) to use `thread(() => document.title)` in a browser build. For explicit control, pass a [DOM handle](packages/browser#use-the-dom-in-a-task-or-actor) to an ordinary task, pool or actor. Try the [Vite example](examples/browser) or the [local analytics demo](examples/analytics) from this checkout. The demo forwards calls and delivers passive events to a local test module. A private `MessagePort` carries session traffic. Use a [classic session](packages/browser#classic-scripts) for scripts that share global variables. See the [offline vendor probes](tests/browser/compatibility) for tested behavior and limitations.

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
pnpm exec vite examples/dom
pnpm exec vite examples/browser
pnpm exec vite examples/analytics
```

Use `pnpm dev` for [the local documentation](http://localhost:4321/threadlyjs/) on the port Astro reports. Use the production preview to test search.

| Command                              | Purpose                                            |
| ------------------------------------ | -------------------------------------------------- |
| `pnpm dev` or `pnpm docs:dev`        | Start Starlight development                        |
| `pnpm build`                         | Build eight ESM packages and their declarations    |
| `pnpm test`                          | Run Vitest                                         |
| `pnpm lint`                          | Check JavaScript and TypeScript with ESLint        |
| `pnpm typecheck`                     | Check tests, packages and Astro files              |
| `pnpm format` or `pnpm format:check` | Apply or verify Prettier formatting                |
| `pnpm docs:build`                    | Generate static documentation and the search index |
| `pnpm docs:preview`                  | Serve the built site locally                       |

## Contributing

Keep work within its package boundary and include tests for observable behavior. Read [CONTRIBUTING.md](CONTRIBUTING.md) for validation, repository workflow and GitHub Pages setup.
