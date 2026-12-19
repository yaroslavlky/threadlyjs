---
title: Installation
---

**Repository setup only.** This project has no public package release. Do not install the unrelated npm package named `threadly` to try these examples.

## Run the documentation

Use Node.js 24.18.1 or later and the pnpm version pinned in the root manifest. From a checkout, run

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Open the local URL printed by Astro, including the project path. For full-text search, use `pnpm docs:build` followed by `pnpm docs:preview`. Pagefind indexes the built pages.

## Check the workspace

Run `pnpm test` for the repository checks and `pnpm build` to generate empty ESM entry points and declarations. The [quick start](../quick-start/) describes the intended developer experience.
