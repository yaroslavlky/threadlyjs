---
title: Contributing
description: Build Threadly locally, run the checks and prepare a change for review.
---

Read the package README, then find a test that exercises the behavior you want to change. For a bug fix, reproduce the failure there first.

## Local checks

Follow the [setup instructions](https://github.com/yaroslavlky/threadlyjs/blob/main/CONTRIBUTING.md#validate-from-the-repository-root) first. The docs build and browser tests need MkDocs. Activate the Python environment in your shell and run these checks from the repository root.

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm docs:build
```

## Review scope

Keep changes within the package that owns the behavior. Test worker changes with real workers and list the environments you checked.

When a public API changes, update the examples and both language versions of the MkDocs site. Run `pnpm docs:build` and check the affected pages and links.

See the [contribution guide](https://github.com/yaroslavlky/threadlyjs/blob/main/CONTRIBUTING.md) for branch and release guidance.
