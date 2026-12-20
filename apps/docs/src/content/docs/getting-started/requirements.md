---
title: Requirements
description: Check module worker support, browser isolation and headers for shared memory.
---

For local development use Node.js 24.18.1 or newer and pnpm 12.25.1. These are repository tool versions. Use Chrome stable and run `pnpm exec playwright install --with-deps firefox webkit` for the additional engines.

## Coverage by host

| Environment        | Exercised in repository checks                                             | Scope                                                             |
| ------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Node.js 24         | Loader and CLI, registered workers, pools, actors, cancellation and memory | Full examples with ESM and erasable TypeScript                    |
| Chrome stable      | Production Vite and React, worker CSP, transfers and shared memory         | Cross-origin isolation for shared memory.                         |
| Firefox and WebKit | Production Vite build, CSP, actor calls and shared memory                  | Both isolated and ordinary pages. WebKit runs through Playwright. |
| Bun 1.3.11         | Worker transport contract                                                  | Bun bundling remains an experiment for a Node output target.      |
| Deno 2.9.9         | Worker transport contract and worker permissions                           | Transport coverage. The Node loader is specific to Node.js.       |

## Alpha and experimental APIs

Core tasks, pool scheduling, shared Int32 records and JSON snapshots are part of the public alpha. [Actors](../../api/actor/), [fixed layouts](../../api/fixed/), [channels and barriers](../../api/synchronization/), and [React hooks](../../api/react/) are experimental. The dynamic shared heap is a separate research prototype. See the [roadmap](../../project/roadmap/) and [bundler coverage](../../api/compiler/).

## Execution requirements

Workers need module support, a reachable worker entry and structured cloning. Browser policies must allow the worker script. In Node.js the entry should point to built ESM.

## Additional requirements for sharing

A browser normally needs a secure context, cross-origin isolation, SharedArrayBuffer and Atomics. A typical server response includes

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Check third-party assets and embeds after enabling isolation. Test the actual worker as well as `crossOriginIsolated`. A missing capability must disable shared operations explicitly. Ordinary tasks can still use messages.

## Check the page

Run this in the browser console on the deployed page. For shared records, all three values should be true.

```js
console.table({
  secure: window.isSecureContext,
  isolated: window.crossOriginIsolated,
  buffer: typeof SharedArrayBuffer !== 'undefined',
})
```

Isolation limits which other origins can interact with your page and which resources it can load. A third-party image or script may need CORS or a compatible `Cross-Origin-Resource-Policy` response. Check the Network panel for blocked resources. If you only need progress updates, [React message mode](../../integrations/react/) works without isolation.

## capabilities()

Call `capabilities(): Capabilities` from `@threadlyjs/core` in the context you want to check. It reports booleans for `moduleWorkers`, `transferables`, `sharedMemory`, `blocking` and `asyncWait` and a numeric `parallelism` hint. These flags describe host features. A worker URL can still fail because of policy or deployment. Use the parallelism hint when estimating pool size.
