---
title: Move a function into a worker
description: Reuse local functions, pass changing inputs and fix capture errors.
---

Use the [build plugin](../getting-started/quick-start.md) and import `thread` by name from `@threadlyjs/core`. Pass values that change as arguments. A value the function reads from outside its body is a **capture**.

## Reuse a local function

Here the host and the worker run the same `sum` function. Try changing `step` and running the example again. Both results change together.

```ts
import { shutdown, thread } from '@threadlyjs/core'

const step = 2
const term = (n: number) => n * step
function sum(n: number) {
  return term(n) + term(n + 1)
}

const calculate = thread(sum)
try {
  console.log(sum(2), await calculate(2)) // 10 10
} finally {
  await shutdown()
}
```

The compiler follows `sum` to `term` and snapshots `step` when you call `thread(sum)`. Initialize `const` helpers and aliases before you bind the task. Function declarations can appear later in the file.

For a helper imported from another module, use `thread(x => imported(x))`. The imported module initializes separately in each worker. Keep page setup and other host-only code out of that module.

A `const state = shared(...)` capture gives each call a live [graph](../api/shared.md). For related writes, use `shared.transaction(state, edit)`. Keep the root open until the calls have finished.

## Fix a mutable capture

A worker cannot follow later changes to a local `let`. The diagnostic identifies the original file, line and column of the capture. Read the dependency chain from the worker API through each local helper to the offending binding.

```ts title="unsupported.ts"
import { thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number) => value < limit)
// unsupported.ts:4:49: Cannot capture "limit". The binding is mutable.
// Pass the needed cloneable data as an explicit argument instead. Dependency chain: thread -> limit.
```

Pass the current limit each time you submit the job.

```ts title="supported.ts"
import { shutdown, thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number, threshold: number) => value < threshold)
try {
  console.log(await allow(7, limit)) // true
  limit = 5
  console.log(await allow(7, limit)) // false
} finally {
  await shutdown()
}
```

## Troubleshoot other captures

| Diagnostic                           | What to change                                                                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `Cannot capture` on a `const` object | Pass cloneable data as an argument. For a getter or host object, read just the fields the worker needs and pass those values. |
| `Cannot capture lexical this`        | Pass the fields the task needs.                                                                                               |
| `Unknown worker binding "document"`  | Pass the page value or [enable DOM access](../integrations/browser.md).                                                       |
| `Dynamic imports are unsupported`    | Use a static import or [register a worker module](../getting-started/registered-workers.md).                                  |
| `not atomic` for `state.count++`     | Use [`atomic.add(state, 'count', 1)`](../api/atomic.md) for a shared counter.                                                 |
