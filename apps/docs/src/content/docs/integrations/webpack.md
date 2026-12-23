---
title: Webpack and Rspack
description: Configure the plugin for a web target and set the worker asset path.
---

Install `@threadlyjs/core` and `@threadlyjs/unplugin` as in the [quick start](../getting-started/quick-start.md). Import `threadly` as the default export from the adapter for your bundler.

- **Webpack 5** — `@threadlyjs/unplugin/webpack`
- **Rspack 2** — `@threadlyjs/unplugin/rspack`

Add `threadly()` to `plugins` and use the `web` target. For TypeScript, keep your bundler’s TypeScript loader enabled.

## Worker URLs

The bundler detects the worker constructor and emits a separate file. Set `output.workerPublicPath` if workers use a different base path. If startup fails after deployment, check the worker URL in the browser's Network panel and confirm that it serves JavaScript.
