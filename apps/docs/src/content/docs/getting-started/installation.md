---
title: Installation
description: Install Threadly from npm for Node.js, a bundler or a React application.
---

## Install the alpha

Use an ESM project with `"type": "module"` in `package.json`. Install the same version of every `@threadlyjs` package. The unscoped `threadly` package on npm belongs to another project.

```sh
npm install @threadlyjs/core@next
```

[Registered worker modules](../registered-workers/) need only the core package. For inline functions, run the command that matches your environment.

```sh
# Node.js 24
npm install -D @threadlyjs/compiler@next

# Vite and other supported bundlers
npm install -D @threadlyjs/unplugin@next
```

For [React hooks](../../integrations/react/), also install `@threadlyjs/react@next` alongside React 18.2 or 19. See the [quick start](../quick-start/) for a Node task and the [Vite guide](../../integrations/vite/) for plugin setup.

## Run the documentation

Use Node.js 24.18.1 or later and the pnpm version pinned in the root manifest. From a checkout, run

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Open the local URL printed by Astro, including the project path. For full-text search, use `pnpm docs:build` followed by `pnpm docs:preview`. Pagefind indexes the built pages.

## Check the workspace

Run `pnpm test` for the repository checks and `pnpm build` to generate ESM entry points and declarations. The [quick start](../quick-start/) runs the Node example.
