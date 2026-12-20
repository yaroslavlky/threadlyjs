---
title: How a task runs
description: Follow a Threadly call across the compiler, queue, transport and worker.
---

Calling `countOrders('777')` sends one request to a worker. The worker scans the orders and returns a count. The caller keeps the promise, while the worker has its own JavaScript globals and module instances. The [bundler quick start](../../getting-started/quick-start/) uses this path in both Vite and Node.js.

New to the terms? Start with [tasks, workers and pools](../../getting-started/concepts/).

## Build once, call many times

During the build, the plugin turns the callback into two pieces of code. The page imports a typed function bound to a module and key. The worker module registers the calculation under that key. At runtime the host sends `'777'` and receives `3700`. The function itself stays in the worker module.

```mermaid
flowchart TB
  accTitle: The two sides of an order search
  accDescr: The build emits a host task and a worker handler. The pool sends the query to the matching worker and resolves the caller's promise with the count.
  Build["Build · thread(fn)"] --> Task["Host · countOrders('777')"]
  Build --> Handler["Worker · registered handler"]
  Task --> Pool["Pool and queue"]
  Pool -->|"key + query"| Handler
  Handler --> Scan["Scan one million IDs"]
  Scan -.->|"3,700 matches"| Pool
  classDef host fill:#182c43,stroke:#8abbe7,color:#e2efff
  classDef build fill:#342c1c,stroke:#e6bf70,color:#ffe6ad
  class Build build
  class Task,Pool host
```

The scheduler needs a worker source and a registry key. It works the same with a [handwritten worker](../../getting-started/registered-workers/) and with code emitted by the [compiler](../compiler-pipeline/). This boundary keeps Babel and the bundler out of the running application. A hand-written module also gives you control over module initialization when an inline closure would be ambiguous.

## Follow one invocation

1. **Submit.** The host keeps a promise and checks the pool's capacity. A full pool rejects before taking any buffers.
2. **Connect.** A new worker advertises its handler keys. An idle worker for this module can skip startup.
3. **Dispatch.** A request carries its own ID. Two calls to the same function share a key but have different IDs.
4. **Reply.** The ID routes the count or error to the right promise, even if another worker finished first.

```mermaid
sequenceDiagram
  accTitle: A cold Threadly request
  accDescr: The host submits a search string. The pool saves the arguments and selects a slot. The worker registers its handlers, then accepts the job and replies with 3700. A warm worker skips the ready handshake.
  participant A as Application
  participant P as Host pool and RPC
  participant W as Worker module
  A->>P: countOrders("777")
  Note over P: Check capacity and save input
  opt Cold start or different worker module
    P->>W: Start module worker
    W-->>P: ready(version, keys)
  end
  P->>W: run(id, key, input)
  Note over W: Restore captures, scan IDs
  W-->>P: result(id, 3700)
  P-->>A: Resolve with 3700
```

The input is fixed at submission. A ready worker can receive small plain inputs directly through the transport’s synchronous snapshot. Changing a plain object after calling the task leaves that job's input unchanged. An explicit transfer moves ownership during the snapshot, even if the request sits in the queue. A shared descriptor keeps both sides attached to the same storage, so a worker write can become visible before its response. [Memory model](../memory-model/)

The scheduler takes the oldest queued request and prefers an idle connection already running the right module. A free slot running another module retires its worker before starting a replacement. The worker limit applies to the whole pool. The queue assigns slots in FIFO order. Different startup and execution times can change which handlers begin and finish first. [Worker lifecycle](../runtime/)

## Responsibility at each boundary

| Boundary                      | Code that owns it                                                                                                             | Practical consequence                                                                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source code to worker modules | `compiler` analyzes bindings and generates paired modules and maps. `unplugin` resolves the emitted worker in the build.      | Build-time capture errors point to the source file. Deploy both outputs from the same build.                                                         |
| Public values to wire data    | `core` binds tasks, packs arguments and restores results.                                                                     | A TypeScript signature helps callers. It cannot validate the application schema of a manually registered handler.                                    |
| Capacity and request lifetime | `scheduler` owns the queue, slot state and request IDs. `runtime` selects native browser or Node transports.                  | Moving to another transport keeps the queue semantics. A failed worker can be replaced without retrying its dispatched request.                      |
| State and ownership           | `memory` owns shared layouts and synchronization. `core` owns actors. `react` adapts task and actor lifetimes to a component. | Choose whether state is copied, shared with explicit coordination, or owned by a single worker. [State and coordination](../state-and-coordination/) |

[Package source](https://github.com/yaroslavlky/threadlyjs/tree/main/packages)
