# @threadlyjs/scheduler

`Scheduler` owns worker slots and a bounded FIFO. The default size is the host parallelism hint minus one, clamped to 1–4, with two waiting places per worker. Idle workers expire after one second. A retiring slot still counts against capacity.

`Connection` validates protocol version and registry keys before sending one request at a time. `serve` accepts a static map of handlers receiving input and an AbortSignal. Generated registry keys include a source revision. Manual keys are application contracts, so version them when you change behavior. A registry cannot detect changed code under an unchanged key.

Queue admission snapshots data. Listed, reachable ArrayBuffers move at submission and cannot be recovered on cancellation. Cancellation rejects the caller, signals the active handler, then retires a worker still busy after 50 ms. Deadlines start at submission. Side effects can survive any interruption. A crash never causes an automatic retry.

`close()` stops admission and drains for up to five seconds by default. Call it when the owning scope ends. The default pool has its own `shutdown()` in [@threadlyjs/core](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/core).
