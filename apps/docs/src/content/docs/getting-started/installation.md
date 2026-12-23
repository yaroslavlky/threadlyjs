---
title: Start here
description: Choose the packages for your application and run your first worker task.
---

If filtering a table freezes the page or building a report delays other requests, move the calculation to a worker. With Threadly, you call a typed function and await its result.

Try the [Playground](https://yaroslavlky.github.io/threadlyjs-playground/) or pick the setup that matches your project. Use the same version of all `@threadlyjs` packages.

| Project                    | Install                                     | Next step                                               |
| -------------------------- | ------------------------------------------- | ------------------------------------------------------- |
| Vite or esbuild            | `@threadlyjs/core` + `@threadlyjs/unplugin` | [Count matching orders](quick-start.md)                 |
| Node.js without a bundler  | `@threadlyjs/core` + `@threadlyjs/compiler` | [Run a script](../integrations/node.md)                 |
| Existing worker files      | `@threadlyjs/core`                          | [Register a handler](registered-workers.md)             |
| React                      | Add `@threadlyjs/react` to the Vite setup   | [Render results and progress](../integrations/react.md) |
| A task that reads the page | Add `@threadlyjs/browser` to the Vite setup | [Enable DOM access](../integrations/browser.md)         |

Ordinary browser tasks work without [isolation headers](requirements.md).

## Choose a worker interface

Use Threadly when you want to call functions across a pool of workers, limit the queue or control who owns a buffer. [Compare the same search](../integrations/vite.md#compare-the-worker-interfaces) with native messages and Threadly.

If you already have a protocol, [Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) give you direct control over messages. [Comlink](https://github.com/GoogleChromeLabs/comlink) exposes an object through a proxy. [Piscina](https://piscinajs.dev/) manages a pool for Node.js.

For small calculations, starting a worker and copying data can take longer than the work itself. [See the measurements](../guide/performance.md).
