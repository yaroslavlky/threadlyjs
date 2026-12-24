---
title: How a task runs
description: Follow a Threadly call across the compiler, queue, transport and worker.
---

In the [quick start](../getting-started/quick-start.md), `await countOrders('777')` returns `3700`. The worker scans the orders while the calling thread stays free. Here’s what happens between the call and the result.

New to the terms? Start with [tasks, workers and pools](../getting-started/concepts.md).

## Build once, call many times

The build plugin creates two modules. Your application imports a typed function that knows the worker URL and a key. The worker registers the calculation under that key. At runtime each call sends the search term. The worker already has the code.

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
  classDef host fill:#292929,stroke:#9b9b9b,color:#f5f5f5
  classDef build fill:#393939,stroke:#bcbcbc,color:#ffffff
  class Build build
  class Task,Pool host
```

The scheduler uses the same URL or factory and key for a [handwritten worker](../getting-started/registered-workers.md) as for a [generated one](compiler-pipeline.md). Babel and the bundler only run at build time. Write a worker module yourself if you need to control its initialization.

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

**What if the input changes while the request waits?** An ordinary object keeps its value from submission. A [transfer](../guide/data.md) normally takes ownership at submission. A shared graph stays live, so you may see a worker’s writes before its reply. See the [memory model](memory-model.md).

**Which worker gets the next request?** The pool assigns slots in queue order and prefers an idle worker with the right module. Switching modules requires stopping the old worker first. Startup times vary, so handlers can start and finish in a different order. See the [worker lifecycle](runtime.md).

## Responsibility at each boundary

| Boundary                      | Code that owns it                                                                                                             | Practical consequence                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source code to worker modules | `compiler` analyzes bindings and generates paired modules and maps. `unplugin` resolves the emitted worker in the build.      | Build-time capture errors point to the source file. Deploy both outputs from the same build.                                                        |
| Public values to wire data    | `core` binds tasks, packs arguments and restores results.                                                                     | A TypeScript signature helps callers. It cannot validate the application schema of a manually registered handler.                                   |
| Capacity and request lifetime | `scheduler` owns the queue, slot state and request IDs. `runtime` selects native browser or Node transports.                  | Moving to another transport keeps the queue semantics. A failed worker can be replaced without retrying its dispatched request.                     |
| State and ownership           | `memory` owns shared layouts and synchronization. `core` owns actors. `react` adapts task and actor lifetimes to a component. | Choose whether state is copied, shared with explicit coordination, or owned by a single worker. [State and coordination](state-and-coordination.md) |

[Package source](https://github.com/yaroslavlky/threadlyjs/tree/main/packages)
