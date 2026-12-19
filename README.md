# <img src="apps/docs/public/favicon.svg" width="36" alt=""> Threadly

**Run CPU-intensive JavaScript and TypeScript in workers.**

Call a typed function and await the result while the browser or Node.js main thread handles other work. Threadly handles message routing and worker reuse. The optional compiler generates the worker module from an inline function. Try the [browser order filter](examples/responsiveness) to compare a main-thread calculation, a Web Worker and Threadly.

**Public alpha · [MIT](LICENSE).** Install the same `next` version of each Threadly package. APIs can change between alpha releases.

```sh
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

Save the example below as `counter.threadly.ts` in an ESM project and run `node --import @threadlyjs/compiler/register counter.threadly.ts` on Node.js 24. For Vite, install `@threadlyjs/unplugin@next` and use the [Vite adapter](packages/unplugin).

## A shared counter

The compiler emits a separate worker module. Each invocation sees the same shared bytes.

```ts
import { thread, shared, atomic, shutdown } from '@threadlyjs/core'

const state = shared({ count: 0 })

const increment = thread(() => {
  atomic.add(state, 'count', 1)
})

try {
  await Promise.all([increment(), increment()])
  console.log(state.count) // 2
} finally {
  await shutdown()
}
```

Use `atomic.add` for concurrent increments. A separate read and write can lose an update. For a compiler-free version use [registered module entries](packages/core).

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

Node.js 24 and Chrome run the end-to-end examples. Browser sharing requires a secure, cross-origin isolated context. Bun and Deno have separate transport tests. See [runtime coverage](packages/runtime) before depending on them. The [shared heap prototype](benchmarks/heap) is isolated from the library.

## Local development

Use Node.js 24.18.1 or later and pnpm 12.25.1 from the root manifest.

```sh
pnpm install --frozen-lockfile
pnpm build
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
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
