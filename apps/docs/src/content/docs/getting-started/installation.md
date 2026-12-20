---
title: 'Start here'
---

Threadly moves CPU-intensive work into module workers and gives the caller a typed promise. Common uses include filtering rows, parsing local files and processing images while the UI or Node event loop handles other work.

[Learn the concepts](../concepts/) · [Follow a request](../../architecture/overview/)

| Environment            | Start with                                                      | Packages                      |
| ---------------------- | --------------------------------------------------------------- | ----------------------------- |
| Node.js 24 backend     | [Add the esbuild adapter](../quick-start/#backend-with-esbuild) | `core` + `unplugin`           |
| Browser with Vite      | [Filter a million orders](../../integrations/vite/)             | `core` + `unplugin`           |
| React 18.2 or 19       | [Recompute and report progress](../../integrations/react/)      | `core` + `unplugin` + `react` |
| Existing worker module | [Register a task](../registered-workers/)                       | `core`                        |

Package names use the `@threadlyjs/` scope. Install matching package versions. To try Threadly without installing it, open the [Playground](https://yaroslavlky.github.io/threadlyjs-playground/). See [platform coverage and browser headers](../requirements/).

## Choose a worker interface

| Tool       | What to write                                                     | When it fits                                                                                                                              |
| ---------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Web Worker | Worker entry, messages, reply routing and errors                  | You need a custom protocol or a single worker and control both ends.                                                                      |
| Comlink    | Worker entry with an exposed object and a host proxy              | You want browser RPC over an existing worker, including proxied callbacks.                                                                |
| Piscina    | Node worker entry and task submission to its pool                 | Your application runs on Node and needs a dedicated worker pool with a configurable queue.                                                |
| Threadly   | An inline callback with a build transform, or a registered module | You want typed function calls and bounded queues across Node and browser builds, with explicit buffer transfer and optional shared state. |

See the same calculation with [native messages and Threadly](../../integrations/vite/#compare-the-worker-interfaces). The transform saves worker and message plumbing. The calculation still runs on the same host worker primitive, and cloning and startup still cost time. [Performance measurements](../../guide/performance/) show where these costs dominate.

[Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) · [Comlink](https://github.com/GoogleChromeLabs/comlink) · [Piscina](https://piscinajs.dev/)
