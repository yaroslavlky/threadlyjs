---
title: Node.js without a bundler
description: Run inline Threadly tasks directly in Node.js or emit ESM files with the CLI.
---

Use the loader to run a script directly or the CLI to build once and deploy the output. Both examples use Node.js 24 in an ESM project. Start with the same two packages.

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/compiler
```

## Run with the loader

Copy the [order-counting task](../getting-started/quick-start.md#run-a-worker-task) into `orders.threadly.ts` and run it. The example prints `3700`.

```sh
node --import @threadlyjs/compiler/register orders.threadly.ts
```

The preload hook transforms files ending in `.threadly.ts`, `.threadly.mts`, `.threadly.js` or `.threadly.mjs`, including modules loaded in workers.

## Emit files with the CLI

Use the CLI when you want to inspect or deploy the generated modules. It accepts a source file ending in `.ts`, `.mts`, `.js` or `.mjs`.

```sh
npx threadly orders.threadly.ts
node --enable-source-maps orders.threadly.ts.threadly-host.mjs
```

Keep `orders.threadly.ts.threadly-worker.mjs` alongside the host file and preserve their relative imports. The loader and CLI accept erasable TypeScript. Run type checking separately.

If you already maintain explicit worker modules, use the [registered-worker example](../getting-started/registered-workers.md).
