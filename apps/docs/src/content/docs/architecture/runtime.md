---
title: Worker lifecycle
description: How Threadly bounds a pool, starts and reuses workers, and handles cancellation and failure.
---

A scheduler slot represents capacity for one worker. It can be empty, hold a reusable connection, serve one request or wait for termination. A slot in termination still counts against capacity, so repeated cancellation cannot spawn an unbounded number of workers.

Both `task(...args)` and `task.run(args, options)` submit the same registration to the default pool. Calling `workers.run(task, args, options)` reads the task’s `entry` and chooses the queue owned by `workers`. The capture snapshot is keyed by the registration. Switching pools preserves those captures, while the selected pool owns the queue, timers and connections. This is why `shutdown()` leaves explicit pools running.

## Admission and backpressure

For a pool with `size: 2` and `maxQueue: 1`, two requests can reserve slots and a third can wait with its input already snapshotted. A fourth outstanding submission rejects with `Worker queue is full` before the scheduler clones or transfers its input. The limit bounds the number of retained snapshots. A large value can still occupy a lot of memory, so a queue limit is separate from a byte budget.

```mermaid
flowchart TB
  accTitle: A pool with two occupied slots and one waiting place
  accDescr: Requests A and B have reserved two worker slots. C waits at the front of the FIFO queue. D exceeds capacity and is rejected before the scheduler snapshots it.
  A["A: active request"] --> S1["Slot 1"]
  B["B: active request"] --> S2["Slot 2"]
  C["C: accepted"] --> Q["Waiting queue: one snapshot"]
  Q -->|"First available slot"| S1
  Q -->|"First available slot"| S2
  classDef queued fill:#352d19,stroke:#e6bf70,color:#ffe6ad
  classDef refused fill:#3b202c,stroke:#df8299,color:#ffd8e4
  class Q queued
  class F refused
  D["D: next submission"] --> F["Worker queue is full"]
```

A larger queue absorbs a burst at the cost of more waiting and more retained inputs. It does not create CPU capacity. A producer can send smaller batches or use [parallel()](../../api/parallel/) to keep fewer submissions in flight. Calling `Promise.all(items.map(run))` submits every item before any response can release a slot.

## Startup and reuse

The browser transport starts a module Web Worker. Node uses `worker_threads` and a file URL. The connection starts a ten-second handshake timer and accepts a `ready` message with the protocol version and registry keys. A request can already occupy the slot while this handshake is pending. The connection checks for the key before posting `run`.

By default each connection handles one request at a time. With `pipeline: true`, the worker may hold one extra call for the same module. It runs that call after the first handler settles. Both count as active, and worker loss can reject both. A reply is matched by its request ID within that connection. Each replacement has a new connection and its own sequence. A valid worker-side error rejects the call and leaves the worker usable. A protocol fault or worker loss closes the connection. In a browser, a worker that silently closes itself may only show up as an expired deadline.

At normal completion, a slot becomes available with the same worker for reuse. After the idle interval (one second by default), the scheduler retires it. Short idle intervals free resources sooner and pay startup again on the next burst. Use [the measurements](../../guide/performance/) to distinguish cold startup from warm round trips.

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

A queued cancellation simply removes the job. The diagram shows an active request for which the cancellation message can be posted. If the connection is still starting or posting fails, the scheduler retires it without that grace period. A synchronous loop must yield to the worker's event loop before `taskSignal()` can observe the cancellation. A [deadline](../../api/pool/) includes the scheduler's snapshot, waiting time and worker startup.

A stop can arrive **after** a synchronous handler has sent its result. The worker remembers the last completed request ID. It ignores that late stop and can safely handle the next search. An invalid or future ID still signals a protocol error.

Recovery tracks consecutive failures on a slot for one worker source. During normal operation the first failure delays reuse by 20 ms, the second by 40 ms. A third failure rejects queued jobs for that source with `RECOVERY_EXHAUSTED`. Switching to another source or returning a successful result resets the count.

The promise is settled once, even if a response arrives after cancellation. That cannot undo a write already made to shared memory or a remote service. A replacement runs future jobs. Replaying a dispatched request after worker loss risks doing the write twice. [Cancellation examples](../../guide/cancellation/)

Closing a pool stops new submissions and drains accepted work. If the shutdown timeout expires, it cancels what remains and waits for retirement. For the default pool, call [shutdown()](../../api/shutdown/). An actor or an explicit pool owns a separate lifetime.
