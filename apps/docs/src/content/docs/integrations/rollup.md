---
title: Rollup, Rolldown and esbuild
description: Build a separate worker file and keep its URL valid after deployment.
---

Install `@threadlyjs/core` and `@threadlyjs/unplugin` as in the [quick start](../getting-started/quick-start.md). Import the default export as `threadly` and add `threadly()` to `plugins`.

| Bundler  | Import from                     | Output settings                              |
| -------- | ------------------------------- | -------------------------------------------- |
| Rollup   | `@threadlyjs/unplugin/rollup`   | `output.format: 'es'` and `output.dir`       |
| Rolldown | `@threadlyjs/unplugin/rolldown` | `output.format: 'es'` and `output.dir`       |
| esbuild  | `@threadlyjs/unplugin/esbuild`  | `bundle: true`, `format: 'esm'` and `outdir` |

## Asset resolution

The host resolves the worker URL relative to its own module. Deploy the output directory with all chunks and imports. For a complete Node.js build, see the [esbuild configuration](../getting-started/quick-start.md#backend-with-esbuild).
