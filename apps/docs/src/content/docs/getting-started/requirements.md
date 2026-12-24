---
title: Requirements
description: Check worker support, browser isolation and response headers.
---

## Execution requirements

Ordinary tasks need a reachable module worker and structured cloning. In Node.js, point the worker URL at built ESM. In a browser, deploy the worker with its imports and allow it in your Content Security Policy.

## Additional requirements for sharing

[Shared memory](../guide/data.md) and [DOM access](../integrations/browser.md) require a secure, cross-origin isolated page with `SharedArrayBuffer` and `Atomics`. Start with these response headers on your server or CDN.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

[Vite](../integrations/vite.md) can set these during development. Keep the headers on cached responses too, including `304 Not Modified`. Check sign-in popups and embedded resources. Third-party scripts and images may need CORS or a compatible `Cross-Origin-Resource-Policy`.

## Check the page

Run this in the console on the deployed page. All three values should be `true`.

```js
console.table({
  secure: window.isSecureContext,
  isolated: window.crossOriginIsolated,
  buffer: typeof SharedArrayBuffer !== 'undefined',
})
```

If isolation is unavailable, you can still pass ordinary arguments, transfer buffers and [report progress with React messages](../integrations/react.md#publish-progress).

## capabilities()

Call `capabilities()` from `@threadlyjs/core` in the environment you want to check. It reports `moduleWorkers`, `transferables`, `sharedMemory`, `blocking`, `asyncWait` and a `parallelism` hint. Test a real worker too. These checks cannot detect a missing file or blocked URL.

## Coverage by host

The repository exercises [Node.js 24](../integrations/node.md), Chrome stable, Firefox and WebKit. [Bun and Deno](../integrations/other-runtimes.md) have narrower transport coverage.

## Core and experimental APIs

Start with tasks and pools. For live nested data, see [shared()](../api/shared.md). For private JSON snapshots, see [shared.json()](../api/shared-json.md). [Actors](../api/actor.md), [fixed layouts](../api/fixed.md), [channels and barriers](../api/synchronization.md), [React hooks](../api/react.md) and [browser integration](../integrations/browser.md) are experimental. See the [roadmap](../project/roadmap.md) for their status.
