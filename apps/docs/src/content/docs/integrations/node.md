---
title: Node.js
---

For a registered module, use a file URL relative to `import.meta.url`. The Node adapter uses `node:worker_threads`. Close explicit pools and dispose actors when their owner finishes.

## Inline tasks

Use the preload hook for development or build static ESM entries for deployment.

```sh
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec threadly examples/node/demo.threadly.ts
node --enable-source-maps examples/node/demo.threadly.ts.threadly-host.mjs
```

Keep the emitted worker beside the host. The Node compiler path uses experimental type stripping and accepts erasable TypeScript. Run type checks separately.
