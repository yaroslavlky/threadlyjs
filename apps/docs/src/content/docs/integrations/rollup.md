---
title: Rollup
---

Use the default factory from `unplugin-threadly/rollup` or `unplugin-threadly/rolldown` in the bundler's plugins list. Both adapters emit a separate worker chunk. Use ESM and an output directory.

## Asset resolution

The host resolves the final chunk URL relative to its own module. Deploy the worker and its imports with the host. The integration tests run emitted entries with Node workers.

For esbuild, use `unplugin-threadly/esbuild` with `bundle: true`, `format: 'esm'` and `outdir`. The worker is emitted as a file asset.
