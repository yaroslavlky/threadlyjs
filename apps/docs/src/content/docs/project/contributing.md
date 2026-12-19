---
title: Contributing
---

Start with the [engineering plan](https://github.com/yaroslavlky/threadly/blob/main/PLAN.md). Choose a task whose prerequisites are met and describe the behavior you expect to verify.

## Local checks

```sh
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm docs:build
```

## Review scope

Keep the change within its package boundary. Add a failing case for each bug, update public examples with the implementation and record which hosts you tested. Mark a task complete only after its acceptance criteria pass.

See the [contribution guide](https://github.com/yaroslavlky/threadly/blob/main/CONTRIBUTING.md) for branch and release guidance.
