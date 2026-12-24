---
title: State and coordination
description: Choose a pooled task, a worker-owned actor, shared storage, or a local concurrency primitive.
---

Where should the state live?

- **Each call stands alone.** Run it in a [pool](../api/pool.md). Consecutive calls may land on different workers.
- **The next call needs the previous result.** Keep the object in an [actor](../api/actor.md).
- **Several workers update the same data.** Choose [shared storage](memory-model.md) and agree on how to synchronize access.

## Actors keep one owner for mutable state

An actor builds one instance in a dedicated worker and exposes only the allowed methods. Its mailbox holds up to 64 calls, including the running one. In the diagram, two calls to `next()` arrive together. The second sees the first update.

```mermaid
sequenceDiagram
  accTitle: An actor serializes method calls around one instance
  accDescr: The host queues two calls without awaiting the first. The worker runs the first to completion before the second starts, so both calls observe the same private counter in order.
  participant A as Application
  participant M as Actor mailbox on host
  participant W as Dedicated worker
  A->>M: next()
  M->>W: Invoke next on the instance
  A->>M: next() again
  Note over M: Second call waits while the first is active
  W-->>M: 1
  M-->>A: First promise resolves
  M->>W: Invoke next again on the same instance
  W-->>M: 2
  M-->>A: Second promise resolves
```

A search index can stay in the worker between queries. Each live actor costs one worker. Read the index through methods and plan how to rebuild it if the worker exits. A method that throws can still leave changes behind. See the [actor contract](../api/actor.md).

## React task results and progress

`useThread()` owns a pool with one worker. When a search query changes, `useThreadMemo()` asks the previous run to stop. Only the latest result can update the component. An older search may already have written to shared memory.

Choose how to deliver progress separately from the result.

| Mode                                                | Where progress lives                                                                                                                     | What React sees                                                                                                                                                                                |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useSharedValue` or `useSharedState` in shared mode | A flat shared object in a 64 KiB arena. Each assignment updates one field.                                                               | React reads a frozen snapshot and coalesces notifications by frame. Workers can observe the updated fields using the same storage. Browser isolation is required.                              |
| The same hook in message mode                       | A local copy starts with the latest fields received by the host. A task gets a copy on submission and a reducer keeps one for its actor. | Each changed field travels back through `BroadcastChannel`. The last received field value wins. Delivery is independent of the task reply and writes are not replicated live to other workers. |

In the [orders example](../integrations/react.md), messages update the progress indicator. The task response tells the UI the scan has finished.

[useThreadReducer()](../api/react.md) uses an actor to run actions in order. Each action receives a copy of the last committed state. If the reducer throws, the hook discards that copy. Ordinary actor methods work on the live instance.

## Local coordination sits above worker scheduling

[parallel()](../api/parallel.md) limits how many callbacks can be in flight and keeps results in input order. For CPU work, pass a worker task. A plain function still runs on the calling thread.

Aborting `parallel()` stops new calls. To cancel running tasks too, pass the signal to `task.run()` or `pool.run()`.

Two [experimental primitives](../api/synchronization.md) coordinate promises within one JavaScript environment. Their handles stay local.

- `channel()` delivers values in order. With zero capacity, sending waits for a receiver. A buffer lets the sender get ahead until it fills.
- `barrier()` releases a group once everyone arrives. If a waiting participant cancels, the whole group rejects so nobody waits forever.
