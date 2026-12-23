---
title: Compiler pipeline
description: See what moves to a worker, when captures are copied, and why the compiler rejects some closures.
---

A worker cannot see variables from the calling module. Threadly builds two ES modules and records which values the worker needs. Follow `multiplier` through the build to see when it gets copied.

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

Babel identifies `thread` by its import, so you can rename the import without affecting unrelated functions named `thread`. Both modules get the same key, which includes the source revision. A stale cached worker can fail the key check before the calculation runs.

1. When you define `calculate`, the host takes a snapshot of `multiplier` (`10`).
2. The worker registers a factory equivalent to `(multiplier) => (value) => value * multiplier`.
3. Each call restores a copy of the snapshot and passes `value` to the resulting function. Imported modules initialize separately when the worker loads them.

| What the callback uses                              | How the compiler handles it                   | Consequence                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Parameter or variable declared inside the callback  | Retains the declaration in the worker code    | Use a parameter for a value that varies per call.                                                                                     |
| Initialized supported constant or literal data      | Passes a host capture to the factory          | The worker gets a snapshot. Mutations of captured ordinary objects are rejected when the compiler cannot establish safe capture.      |
| Worker-safe static import                           | Copies the used import into the worker graph  | A helper or package initializes in the worker's own module instance. A local dependency that imports the host entry fails validation. |
| Recognized shared handle                            | Passes a descriptor instead of copying fields | The worker opens the same storage. A read–modify–write on a shared Int32 capture needs `atomic`.                                      |
| Mutable outer binding, lexical `this` or `document` | Reports a diagnostic at the original location | Pass current data as arguments and keep DOM operations on the host.                                                                   |

[Allowed and rejected examples](../guide/captures.md)

## Where local functions run

For each task, actor or hook, the compiler follows references to local functions. It visits each function once, including mutually recursive functions. The worker gets those declarations in source order without importing the host or running unrelated setup code.

Helpers that read captures or use the DOM stay inside the factory with their callers. This keeps state specific to each call. Helpers passed as values also stay there. Other helpers that are only called can share a single declaration in the worker module.

## What the adapter adds

The compiler emits both modules and their source maps. The [bundler plugin](../getting-started/quick-start.md) connects the caller to the worker file.

- Vite wraps a worker constructor in a factory. Importing the host during SSR starts no worker.
- Rollup and Rolldown emit a separate chunk. esbuild emits a file asset.
- Node.js can resolve a worker relative to `import.meta.url`. [Inspect both modules with the CLI](../integrations/node.md).

React hooks keep host calls and dependencies on the React side. The compiler extracts the worker callback and registers it with `@threadlyjs/react/worker`. This lets `useThreadMemo` reevaluate on host dependency changes without importing React or rendering a component in the worker. [React state semantics](state-and-coordination.md#react-task-results-and-progress)

For worker-specific setup or versioned handler keys, [register the worker yourself](../getting-started/registered-workers.md).

## Worker dependency checks

**An import leads back to the host.** Move shared helpers to a module that both sides can import safely. Adapters check resolved imports and re-exports. Vite dev checks each request as it transforms it. The CLI and Node loader check relative static imports on disk.

**The worker and host share a chunk.** Exclude the host from the `manualChunks` group containing the worker’s helpers. Loading that chunk would run host initialization again, so the adapter stops the build before writing it. Check external dependencies and code injected by later plugins yourself.
