---
title: Rollup, Rolldown and esbuild
description: Bundle worker modules with Rollup, Rolldown or esbuild.
---

Use the default factory from `@threadlyjs/unplugin/rollup` or `@threadlyjs/unplugin/rolldown` in the bundler's plugins list. Both adapters emit a separate worker chunk. Use ESM and an output directory.

## Asset resolution

The host resolves the final chunk URL relative to its own module. Deploy the worker and its imports with the host. The integration tests run emitted entries with Node workers.

For esbuild, use `@threadlyjs/unplugin/esbuild` with `bundle: true`, `format: 'esm'` and `outdir`. The worker is emitted as a file asset.

See the [quick start](../../getting-started/quick-start/#backend-with-esbuild) for a complete esbuild configuration targeting Node.js.
