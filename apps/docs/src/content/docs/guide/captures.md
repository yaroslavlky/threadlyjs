---
title: 'Move a function into a worker'
---

Use a named import of `thread` from `@threadlyjs/core` and pass an inline callback or a top-level function from the same module. Pass changing values as arguments. The compiler snapshots supported constants at binding and copies ordinary captures for each task. Shared handles retain their backing storage.

| Code inside an extracted task                              | Outcome                                               | Fix or constraint                                                                                             |
| ---------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Read `const scale = 2` initialized before the call         | Accepted                                              | Use the argument list if the value changes.                                                                   |
| Read `settings.scale` from a local constant literal object | Accepted                                              | The compiler must prove the literal is neither mutated nor escaped.                                           |
| Call a helper from a static local or npm import            | Accepted when the dependency is worker-safe           | Modules initialize independently in workers. Import directly and keep the host entry out of the worker graph. |
| Capture `let limit = 10` or read a mutated `const` object  | `Cannot capture "limit"` or the object's binding name | Pass the current value at submission.                                                                         |
| Call a nested host closure or use lexical `this`           | `Cannot capture …` or `Cannot capture lexical this`   | Move the helper into an imported module or pass the needed fields.                                            |
| Read `document.title`                                      | `Unknown worker binding "document"`                   | Enable `dom` for [browser tasks](../../api/thread/) or pass the title.                                        |
| Call `import('./helper.js')`                               | `Dynamic imports are unsupported`                     | Use a static import of a worker-safe helper.                                                                  |
| Increment a recognized shared capture with `state.count++` | Diagnostic containing `not atomic`                    | Use `atomic.add(state, 'count', 1)`.                                                                          |

A chain of top-level `const` aliases can refer to a local function. For example, after `const calculate = sum` you can call `thread(calculate)`. Initialize each alias after its target. An imported identifier may be a registered entry. To call an imported function, use `thread(x => imported(x))`.

## Reuse a local function

A task can use a top-level function declaration or a `const` initialized with an arrow or function expression. The original function stays available on the host. Both `thread(sum)` and `thread(n => sum(n))` use the same dependency rules.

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

The worker gets both functions and one snapshot of `step`. Initialize `const` helpers before binding the task. Function declarations can appear later. If `step` becomes a `let`, the error points to its use in `term` and includes `thread -> sum -> term -> step`. Pass changing values as arguments. Properties added to functions on the host are unsupported.

## Fix a mutable capture

Compile the first snippet with the [bundler plugin](../../getting-started/quick-start/) to reproduce the diagnostic. In the replacement, the caller snapshots the current limit at submission. The compiler reports unsupported extraction as `ThreadlyCompileError` with the source location. If the function genuinely needs its own module initialization, [register it explicitly](../../getting-started/registered-workers/).

```ts title="unsupported.ts"
import { thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number) => value < limit)
// ThreadlyCompileError: Cannot capture "limit" ...
```

```ts title="supported.ts"
import { shutdown, thread } from '@threadlyjs/core'

const allow = thread((value: number, limit: number) => value < limit)
try {
  console.log(await allow(7, 10)) // true
} finally {
  await shutdown()
}
```
