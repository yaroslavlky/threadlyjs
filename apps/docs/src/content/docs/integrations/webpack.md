---
title: Webpack and Rspack
description: Configure the Webpack or Rspack plugin and resolve worker assets.
---

Register the default factory from `@threadlyjs/unplugin/webpack` in Webpack 5 or `@threadlyjs/unplugin/rspack` in Rspack 2. Use a web target. TypeScript inputs need the bundler's TypeScript loader.

## Worker URLs

The adapter emits a static worker constructor that the bundler can analyze. Set `output.workerPublicPath` when worker chunks use a distinct base path. The browser fixtures check that changing a task or its imported helper updates the worker chunk and its result.
