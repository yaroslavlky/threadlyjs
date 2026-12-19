---
title: Requirements
description: Check module worker support, browser isolation and headers for shared memory.
---

For local development use Node.js 24.18.1 or newer and pnpm 12.25.1. These are repository tool versions. Use Chrome stable for the Playwright suite.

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
