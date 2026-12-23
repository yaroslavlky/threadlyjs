---
title: Worker lifecycle
description: How Threadly bounds a pool, starts and reuses workers, and handles cancellation and failure.
---

Cancelling a task can reject your promise before its worker stops. The worker still occupies a slot until it finishes or terminates. This keeps the number of workers within `size` even when you cancel many tasks at once.

`task(...args)` and `task.run(args, options)` use the default pool. `workers.run(task, args, options)` uses your pool with the same captured values. Each pool owns its queue, timers and connections. `shutdown()` closes only the default pool.

## Admission and backpressure

With `size: 2` and `maxQueue: 1`, two calls can run and one can wait. A fourth call rejects with `Worker queue is full` before the pool copies or transfers its input. The limit counts jobs. A single queued image can still take up megabytes.

```mermaid
flowchart TB
  accTitle: A pool with two occupied slots and one waiting place
  accDescr: Requests A and B have reserved two worker slots. C waits at the front of the FIFO queue. D exceeds capacity and is rejected before the scheduler snapshots it.
  A["A: active request"] --> S1["Slot 1"]
  B["B: active request"] --> S2["Slot 2"]
  C["C: accepted"] --> Q["Waiting queue: one snapshot"]
  Q -->|"First available slot"| S1
  Q -->|"First available slot"| S2
  classDef queued fill:#393939,stroke:#bcbcbc,color:#ffffff
  classDef refused fill:#392323,stroke:#cb8080,color:#ffdede
  class Q queued
  class F refused
  D["D: next submission"] --> F["Worker queue is full"]
```

`Promise.all(items.map(run))` submits the entire list at once. To limit memory use, send smaller batches or use [parallel()](../api/parallel.md). Increasing `maxQueue` absorbs bursts but also keeps more inputs in memory.

## Startup and reuse

Browsers start a module Web Worker. Node.js uses `worker_threads` with a file URL. The pool reserves a slot and waits up to 10 seconds for a `ready` message with the protocol version and handler keys. It checks the key before sending `run`.

By default a worker accepts one request at a time. With `pipeline: true`, it may accept one extra request for the same module. It runs them in sequence. Both count as active and both can fail if the worker exits.

Each connection matches replies by request ID. A handler exception rejects one request. A protocol fault or worker loss closes the connection. In a browser, a worker can close silently, so set a deadline to bound the wait.

An idle worker stays available for reuse for 1 second by default. A shorter interval frees resources sooner but the next call may pay the [startup cost](../guide/performance.md) again.

## Cancellation and recovery

```mermaid
sequenceDiagram
  accTitle: An active request can reject before its worker is free
  accDescr: The host posts cancel and rejects the application promise immediately. The worker still occupies the slot. If it settles within 50 milliseconds the slot can be reused. Otherwise the scheduler waits for termination before the slot can start a replacement.
  participant A as Application
  participant P as Scheduler
  participant W as Active worker
  A->>P: Abort signal or deadline
  P->>W: cancel(id)
  P-->>A: Reject request
  alt Handler settles within 50 ms
    W-->>P: Result or error
    Note over P: Slot becomes available
  else Handler still running
    P->>W: Terminate
    Note over P: Wait for termination before reusing the slot
  end
```

A [deadline](../api/pool.md) includes copying input, queue time and worker startup. What happens when it expires depends on where the job is.

- **Queued.** The pool removes the job.
- **Starting or unreachable.** The pool retires the worker immediately.
- **Running.** The worker receives a cancellation message and has time to stop. A CPU loop must yield to the event loop before [taskSignal()](../api/task-signal.md) can observe the cancellation.

If cancellation arrives after the reply, the worker recognizes the last completed request ID and ignores the late message. An invalid or future ID is a protocol error.

The pool counts consecutive failures per slot for the same worker source. The first two retries of the connection wait 20 ms and 40 ms respectively. A third failure rejects queued jobs for that source with `RECOVERY_EXHAUSTED`. A successful result or a source change resets the count.

[Cancellation](../guide/cancellation.md) cannot undo a write to shared memory or an external service. The pool discards late results and never automatically replays a dispatched request after worker loss. A retry could apply that write twice.

Closing a pool stops new submissions and drains accepted work. If the shutdown timeout expires, it cancels what remains and waits for retirement. For the default pool, call [shutdown()](../api/shutdown.md). An actor or an explicit pool owns a separate lifetime.
