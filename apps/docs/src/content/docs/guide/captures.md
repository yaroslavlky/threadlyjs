---
title: 'Move a function into a worker'
---

Use a named import of `thread` from `@threadlyjs/core` and define the callback at the call site. Pass changing values as arguments. The compiler snapshots supported constants at binding and copies ordinary captures for each task. Shared handles retain their backing storage.

| Code inside an extracted task                              | Outcome                                               | Fix or constraint                                                                                             |
| ---------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Read `const scale = 2` initialized before the call         | Accepted                                              | Use the argument list if the value changes.                                                                   |
| Read `settings.scale` from a local constant literal object | Accepted                                              | The compiler must prove the literal is neither mutated nor escaped.                                           |
| Call a helper from a static local or npm import            | Accepted when the dependency is worker-safe           | Modules initialize independently in workers. Import directly and keep the host entry out of the worker graph. |
| Capture `let limit = 10` or read a mutated `const` object  | `Cannot capture "limit"` or the object's binding name | Pass the current value at submission.                                                                         |
| Call a closure declared in the host or use lexical `this`  | `Cannot capture …` or `Cannot capture lexical this`   | Move the helper into an imported module or pass the needed fields.                                            |
| Read `document.title`                                      | `Unknown worker binding "document"`                   | Read on the host and pass the title.                                                                          |
| Call `import('./helper.js')`                               | `Dynamic imports are unsupported`                     | Use a static import of a worker-safe helper.                                                                  |
| Increment a recognized shared capture with `state.count++` | Diagnostic containing `not atomic`                    | Use `atomic.add(state, 'count', 1)`.                                                                          |

## Fix a mutable capture

Compile the first snippet with the [Node loader](../../getting-started/quick-start/) to reproduce the diagnostic. In the replacement, the caller snapshots the current limit at submission. The compiler reports unsupported extraction as `ThreadlyCompileError` with the source location. If the function genuinely needs its own module initialization, [register it explicitly](../../getting-started/registered-workers/).

```ts title="unsupported.threadly.ts"
import { thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number) => value < limit)
// ThreadlyCompileError: Cannot capture "limit" ...
```

```ts title="supported.threadly.ts"
import { shutdown, thread } from '@threadlyjs/core'

const allow = thread((value: number, limit: number) => value < limit)
try {
  console.log(await allow(7, 10)) // true
} finally {
  await shutdown()
}
```
