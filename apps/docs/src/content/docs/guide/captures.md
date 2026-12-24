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

A worker cannot follow later changes to a local `let`. The compiler points to the unsupported capture, even inside a helper.

```ts title="unsupported.ts"
import { thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number) => value < limit)
// ThreadlyCompileError: Cannot capture "limit" ...
```

Pass the current limit each time you submit the job.

```ts title="supported.ts"
import { shutdown, thread } from '@threadlyjs/core'

const allow = thread((value: number, limit: number) => value < limit)
try {
  console.log(await allow(7, 10)) // true
} finally {
  await shutdown()
}
```

## Troubleshoot other captures

| Diagnostic                           | What to change                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `Cannot capture` on a `const` object | Pass it as an argument if the compiler cannot prove that the literal stays private and unchanged. |
| `Cannot capture lexical this`        | Pass the fields the task needs.                                                                   |
| `Unknown worker binding "document"`  | Pass the page value or [enable DOM access](../integrations/browser.md).                           |
| `Dynamic imports are unsupported`    | Use a static import or [register a worker module](../getting-started/registered-workers.md).      |
| `not atomic` for `state.count++`     | Use [`atomic.add(state, 'count', 1)`](../api/atomic.md) for a shared counter.                     |
