---
title: Node.js
description: Load inline tasks in Node.js or compile them into standalone ESM files.
---

For a registered module, use a file URL relative to `import.meta.url`. The Node adapter uses `node:worker_threads`. Close explicit pools and dispose actors when their owner finishes.

## Inline tasks

The [quick start](../../getting-started/quick-start/) uses the preload hook. It transforms files ending in `.threadly.ts`, `.threadly.mts`, `.threadly.js` or `.threadly.mjs`, including worker modules loaded through the hook.

From a built checkout, run the demo with the hook or use the CLI to generate static files for deployment.

```sh
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec threadly examples/node/demo.threadly.ts
node --enable-source-maps examples/node/demo.threadly.ts.threadly-host.mjs
```

Keep the emitted worker beside the host. The Node compiler path uses experimental type stripping and accepts erasable TypeScript. Run type checks separately.
