---
title: State and coordination
description: Choose a pooled task, a worker-owned actor, shared storage, or a local concurrency primitive.
---

Start with where the state should live. An independent calculation can run in any available pool slot. A stateful object can stay in one actor. Data that more than one worker must update needs an explicit shared representation and synchronization rule. These are different ownership contracts even when the caller uses `await` in every case.

## Actors keep one owner for mutable state

An actor creates a dedicated worker and constructs the instance there. The worker advertises its method allowlist. The host exposes a proxy for those methods and puts calls in a mailbox. The mailbox admits at most 64 calls including the active method. The scheduler used by ordinary tasks has interchangeable slots, so a pool task cannot assume that the next call will see state left in a worker's module.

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

This fits a worker-owned parser or index that receives commands in order. The worker keeps its state without sending the entire object back after each call. Callers give up direct field access, and each live actor costs a worker. Serial order is not transaction rollback. A method can change the instance before throwing. If the worker exits, the handle becomes invalid. Restoring an index or replaying writes requires application-owned state and a recovery policy. [Actor contract](../../api/actor/)

## React task results and progress

`useThread()` keeps a pool sized to one worker per hook. When the query changes, `useThreadMemo()` requests cancellation of the previous run. A result can update the component only if it still belongs to the latest request. This prevents a stale search from replacing a newer result without promising to undo the old computation's writes.

Worker progress and task results have separate delivery rules:

| Mode                                                | Where progress lives                                                                                                                     | What React sees                                                                                                                                                                                |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useSharedValue` or `useSharedState` in shared mode | A bounded shared JSON document. Each field assignment publishes a snapshot.                                                              | React reads a frozen snapshot and coalesces notifications by frame. Workers can observe the updated document using the same storage. Browser isolation is required.                            |
| The same hook in message mode                       | A local copy starts with the latest fields received by the host. A task gets a copy on submission and a reducer keeps one for its actor. | Each changed field travels back through `BroadcastChannel`. The last received field value wins. Delivery is independent of the task reply and writes are not replicated live to other workers. |

The orders example uses messages for an independent scan's progress. The UI still uses the task response to decide when the scan has finished. Use [the React example](../../integrations/react/) to try this distinction.

`useThreadReducer()` uses the actor path because actions depend on the result of earlier actions. Each reducer receives a clone of the current committed state. A reducer that throws discards that draft. This is a property of the reducer adapter, while a generic actor method can mutate its live instance. [React hook contracts](../../api/react/)

## Local coordination sits above worker scheduling

`parallel()` controls how many item callbacks have been invoked and are awaiting completion. It preserves result order even when work completes out of order. It may feed worker tasks, but a normal callback that performs a CPU-heavy loop still runs in the caller's isolate. The scheduler separately bounds running workers and pending inputs. An abort of `parallel()` stops new items, while an active worker needs its own signal passed to `task.run()` or `pool.run()`.

The experimental `channel()` and `barrier()` coordinate promises in a single isolate. A channel imposes FIFO backpressure. A zero-capacity send waits for a receiver, and a bounded buffer lets a producer get ahead by at most its capacity. A barrier releases one generation of arrivals together. Cancelling an already waiting arrival breaks that generation so peers do not wait forever for a party that left. Neither primitive supplies cross-worker transport or shared storage. [Synchronization APIs](../../api/synchronization/)
