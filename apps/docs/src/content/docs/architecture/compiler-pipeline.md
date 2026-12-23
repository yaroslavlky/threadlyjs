---
title: Compiler pipeline
description: See what moves to a worker, when captures are copied, and why the compiler rejects some closures.
---

A JavaScript closure depends on its original lexical environment. Sending function source would discard that environment and would still require evaluating the source inside the worker. Threadly emits ordinary ESM and describes what the runtime needs to restore the call. Manual registration uses the same runtime with an explicit worker entry. [How a task runs](../overview/)

## From a call site to two modules

```ts
import { thread } from '@threadlyjs/core'

const multiplier = 10
const calculate = thread((value: number) => value * multiplier)
```

```mermaid
flowchart TB
  accTitle: The compiler emits separate host and worker modules
  accDescr: The transform resolves the thread import and analyzes the callback bindings. The host keeps a binding with its captures. The worker registers a factory with the same key. Both modules have source maps, and the bundler resolves the worker asset.
  S["Source module with thread(fn)"] --> B["Resolve imports and lexical bindings"]
  B --> C["Resolve helpers, captures and imports"]
  C --> H["Host: bindTask(source, key, captures)"]
  C --> W["Worker: expose(key to factory)"]
  H --> E["Bundler: host module and worker asset"]
  W --> E
```

Babel resolves the imported `thread` symbol. An alias of the import works. A local function that happens to be called `thread` is left alone. For an eligible call, its callback becomes a function factory whose parameters are the captured values. The host and the worker get the same generated key, which includes a revision of the source module. A cached worker from a different revision can fail the registry check before executing a handler.

In the example, `value` is local to the callback. `multiplier` is a capture initialized before the call. Conceptually, the host binds `[multiplier]`, and the worker registers `(multiplier) => (value) => value * multiplier`. At execution the worker restores captures, calls the factory and passes the invocation arguments to the function it returns. A plain capture is snapshotted at binding and copied for each call. Module imports follow different timing and initialize independently when a worker loads them.

| What the callback uses                              | How the compiler handles it                   | Consequence                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Parameter or variable declared inside the callback  | Retains the declaration in the worker code    | Use a parameter for a value that varies per call.                                                                                     |
| Initialized supported constant or literal data      | Passes a host capture to the factory          | The worker gets a snapshot. Mutations of captured ordinary objects are rejected when the compiler cannot establish safe capture.      |
| Worker-safe static import                           | Copies the used import into the worker graph  | A helper or package initializes in the worker's own module instance. A local dependency that imports the host entry fails validation. |
| Recognized shared handle                            | Passes a descriptor instead of copying fields | The worker opens the same storage. A read–modify–write on a shared Int32 capture needs `atomic`.                                      |
| Mutable outer binding, lexical `this` or `document` | Reports a diagnostic at the original location | Pass current data as arguments and keep DOM operations on the host.                                                                   |

[Allowed and rejected examples](../../guide/captures/)

## Where local functions run

The compiler follows lexical bindings from each task, actor or hook. It visits each reachable function once per entry, including recursive groups. It copies declarations in source order without running unrelated initializers or importing the host module.

A helper that reads a snapshot or a DOM binding lives inside the factory alongside its callers. This keeps each submission’s state separate. Helpers used only as calls and independent of those values can share one declaration in the worker module. Functions passed to other code as values stay local to the factory.

## What the adapter adds

The compiler emits code and maps for both modules. The bundler adapter gives the generated worker its own entry and wires the host to the emitted asset. Vite imports a worker constructor and wraps it in a factory, so importing the host during SSR does not immediately start a browser worker. Rollup and Rolldown emit a separate chunk and esbuild emits a file asset. Node without a bundler can resolve a worker file relative to `import.meta.url`. [Bundler quick start](../../getting-started/quick-start/) · [Inspect both modules with the CLI](../../integrations/node/)

React hooks keep host calls and dependencies on the React side. The compiler extracts the worker callback and registers it with `@threadlyjs/react/worker`. This lets `useThreadMemo` reevaluate on host dependency changes without importing React or rendering a component in the worker. [React state semantics](../state-and-coordination/#react-task-results-and-progress)

Choose the plugin when a small callback has explicit, analyzable dependencies. For worker-specific initialization or handler contracts you version independently, register a module directly. That gives you control over the worker's imports and versioned keys without asking the compiler to guess which host code should move.

## Worker dependency checks

Adapters check the imports and re-exports resolved by the bundler. A path back to the host entry stops the build. Vite dev checks dependencies as requests are transformed. The CLI and Node loader check relative static imports on disk.

Even with no import path back to the host, a `manualChunks` rule can put a shared helper and the host in one chunk. Loading that chunk would run host initialization again. The adapter checks output membership before writing. If a grouping rule causes this error, exclude the host from the group. External modules and code injected by later plugins must be safe to run in workers.
