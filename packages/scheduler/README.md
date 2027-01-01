# @threadlyjs/scheduler

`Scheduler` owns worker slots and a bounded FIFO. The default size is the host parallelism hint minus one, clamped to 1–4, with two waiting places per worker. Idle workers expire after one second. The registry handshake has a 10-second limit; set `startupTimeoutMs` on a pool for slower worker initialization. Task deadlines are independent. A retiring slot still counts against capacity.

`Connection` validates protocol version and registry keys before sending one request at a time. `serve` accepts a static map of handlers receiving input and an AbortSignal. Generated registry keys include a source revision. Manual keys are application contracts, so version them when you change behavior. A registry cannot detect changed code under an unchanged key.

Queue admission snapshots data. Ordinary transfers move listed, reachable ArrayBuffers at submission, even while queued. Cancellation cannot recover a detached buffer. Cancellation rejects the caller, signals the active handler, then retires a worker still busy after 50 ms. Deadlines start at submission. Side effects can survive any interruption. A crash never causes an automatic retry.

`stats()` snapshots `active` (assigned jobs), `queued`, `workers` (open connections) and `retiring` (slots in termination or recovery). A slot switching worker modules can have an assigned job while the previous connection retires. Read these counters for diagnostics. Admission is decided atomically by the scheduler on each submission.

Use `ThreadlyError.code` for host failures. A full queue rejects with `QUEUE_FULL` before transfer. A closed pool rejects new submissions with `POOL_CLOSED`. A lost connection reports `WORKER_FAILED` with its cause. A task deadline still rejects with `TimeoutError`, and an abort preserves the caller's reason.

`close()` stops admission and drains for up to five seconds by default. After that it cancels outstanding calls and waits for worker termination and any active result decoder to release its lease. Call it when the owning scope ends. The default pool has its own `shutdown()` in [@threadlyjs/core](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/core).

## Dispatch and ownership

A ready, idle worker can take a small plain argument graph immediately. The transport snapshots it synchronously in `post`. Startup, contention, getters, explicit transfers and controlled calls keep the submission snapshot. The scheduler can move private copies of buffers in that snapshot when sending the request. The caller retains the originals unless it requested a transfer. Explicit transfers on calls requiring a negotiated codec (such as a graph or nested shared handles) snapshot at submission and detach originals immediately before posting to a compatible worker. Rejection before then preserves ownership. A post that throws after detachment cannot restore the originals. The FIFO unlinks a cancelled job directly.

A graph reservation outlives a cancelled promise when its worker is still running. The scheduler releases it after the reply or confirmed termination. An unconfirmed loss can invalidate the graph. Drain the pool before closing the graph.

Experimental `sharedFrames: true` allows matching peers to reuse shared binary slots. This is off by default. Eligible private buffers are copied into a slot and copied out at the destination. Other values keep native transport. Explicit transfer lists take precedence.

Use `{ isolation: 'dedicated' }` in `Scheduler.run` to create a fresh worker for one submission. It can replace an idle worker and counts toward the usual capacity. Its slot cannot accept lookahead. Normal results and handler errors settle after the worker retires. Cancellation still rejects immediately and allows the usual cleanup interval. A custom transport factory must create a new worker on every invocation. Worker isolation separates module state and timers, while external effects and shared memory persist.

Set `pipeline: true` to post at most one extra request per worker after all slots are occupied. Both calls must permit reuse, use the same source, have no signal or deadline and fit the existing capacity. The peer must advertise support. The worker serializes handlers, so an async handler keeps exclusive access to task state until it settles. Posted requests count as active, including the second request. A crash can reject both. Neither is replayed. Keep the default off when slow jobs could hold up work better assigned to the next free worker.

A synchronous handler can finish before its cancellation message arrives. The worker ignores stops for completed request IDs, so the next request can reuse the connection. A stop for an unknown or invalid ID is still a protocol error.

Recovery counts consecutive connection failures for the same source on a slot. The first two failures introduce 20 ms and 40 ms backoffs during normal operation. The third rejects waiting jobs for that source with `RECOVERY_EXHAUSTED`. A successful call or switching sources starts a fresh count.
