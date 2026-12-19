# <img src="apps/docs/public/favicon.svg" width="36" alt=""> Threadly

**Write JavaScript. Run in parallel.**

Threadly is a multithreading library in early development for JavaScript and TypeScript. The goal is to make CPU-intensive work feel like an ordinary asynchronous function call, with explicit control over shared data and worker lifetimes.

**Early development.** Run the [Node.js](examples/node) and [Vite](examples/vite) examples from this checkout. The seven packages are private. The npm package named `threadly` belongs to another project. No license has been selected.

## A shared counter

The compiler emits a separate worker module. Each invocation sees the same shared bytes.

```ts
import { thread, shared, atomic } from 'threadly'

const state = shared({ count: 0 })

const increment = thread(() => {
  atomic.add(state, 'count', 1)
})

await Promise.all([increment(), increment()])

console.log(state.count) // 2
```

Use `atomic.add` for concurrent increments. A separate read and write can lose an update. For a compiler-free version use [registered module entries](packages/threadly).

## Design goals

- Use the same typed task interface in browsers and Node.js.
- Bound concurrency, queue length and resource lifetimes.
- Distinguish copied values, transferred buffers and shared memory.
- Support explicit worker modules independently of build-time extraction.
- Reject unsupported closures and unavailable capabilities with actionable errors.

## Architecture

| Package                                 | Responsibility                                                    |
| --------------------------------------- | ----------------------------------------------------------------- |
| [threadly](packages/threadly)           | Public API and composition                                        |
| [@threadly/core](packages/core)         | Scheduling, RPC, cancellation and lifecycle                       |
| [@threadly/runtime](packages/runtime)   | Capability detection and host-specific worker transports          |
| [@threadly/memory](packages/memory)     | Standalone shared layouts, views and atomics                      |
| [@threadly/compiler](packages/compiler) | Binding analysis, worker extraction and source maps               |
| [@threadly/react](packages/react)       | Experimental React hooks for tasks, reducers and shared snapshots |
| [unplugin-threadly](packages/unplugin)  | Worker builds for six bundlers                                    |

[Documentation](apps/docs/src/content/docs/introduction/overview.md) · [Worker lifecycle](packages/core) · [Memory model](packages/memory) · [Roadmap](apps/docs/src/content/docs/project/roadmap.md)

## Compatibility

Node.js 24 and Chrome run the end-to-end examples. Browser sharing requires a secure, cross-origin isolated context. Bun and Deno have separate transport tests. See [runtime coverage](packages/runtime) before depending on them. The [shared heap prototype](benchmarks/heap) is isolated from the library.

## Local development

Use Node.js 24.18.1 or later and pnpm 12.25.1 from the root manifest.

```sh
pnpm install --frozen-lockfile
pnpm build
node --import @threadly/compiler/register examples/node/demo.threadly.ts
pnpm exec vite examples/vite
pnpm exec vite examples/react
```

Use `pnpm dev` for [the local documentation](http://localhost:4321/threadly/) on the port Astro reports. Use the production preview to test search.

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
