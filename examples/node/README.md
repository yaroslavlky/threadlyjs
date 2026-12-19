# Node.js

From the repository root, build the workspaces with `pnpm build`. Run the example directly on Node 24 with `node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts`.

For an ahead-of-time build, run `node packages/compiler/dist/cli.mjs examples/node/demo.threadly.ts` then `node --enable-source-maps examples/node/demo.threadly.ts.threadly-host.mjs`. Keep the emitted worker beside the host. Both modes use ESM and erasable TypeScript.
