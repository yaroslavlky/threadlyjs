---
title: Requirements
---

For local development use Node.js 24.18.1 or newer and pnpm 12.25.1. These are repository tool versions. Supported consumer runtimes will be established by integration tests.

## Planned execution requirements

Workers need module support, a reachable worker entry and structured cloning. Browser policies must allow the worker script. In Node.js the entry should point to built ESM.

## Additional requirements for sharing

A browser normally needs a secure context, cross-origin isolation, SharedArrayBuffer and Atomics. A typical server response includes

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Check third-party assets and embeds after enabling isolation. Test the actual worker as well as `crossOriginIsolated`. A missing capability must disable shared operations explicitly. Ordinary tasks can still use messages.
