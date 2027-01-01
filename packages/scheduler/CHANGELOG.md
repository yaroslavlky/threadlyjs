# @threadlyjs/scheduler

## 0.6.0

No changes in this release.

## 0.5.0

### Patch Changes

- eb37043: Wait for cancelled local result decoders to release their leases before closing the pool. Check the drain deadline before posting work even if the shutdown timer has not run yet.
- 6e7bd46: Prevent expired calls from posting when a worker becomes ready before the timeout callback runs. Do not start queued calls after the pool's drain timeout, including transfers waiting for a compatible worker.

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

## 0.3.0

No changes in this release.

## 0.2.0

### Minor Changes

- Add `isolation: 'dedicated'` to run a submission in a fresh worker within the existing pool limits. Dedicated workers skip pipelining and retire after one job.

## 0.1.1

### Patch Changes

- bc49895: Reduce ordinary task codec allocations without changing the protocol or shared-handle semantics. Add an optional pool `startupTimeoutMs` for worker modules with slow initialization; the default remains 10 seconds, and task deadlines stay independent.

## 0.1.0

### Minor Changes

- Post eligible tasks directly to ready workers and move private queue buffers on dispatch. Add opt-in one-call lookahead, ordered pool batches and explicit worker result transfers. Upgrade host and worker packages together.
- Bound worker concurrency and queue capacity, with per-call deadlines and cancellation.
- Expose assigned jobs, queue length, open connections and retiring slots through `Scheduler.stats()`. Add `ThreadlyError.code` for scheduling and connection failures.

### Patch Changes

- Ignore late cancellations for completed requests so the next call can reuse the worker. Start a fresh recovery budget when a slot switches worker sources.

## 0.1.0-alpha.1

### Minor Changes

- Expose assigned jobs, queue length, open connections and retiring slots through `Scheduler.stats()`. Add `ThreadlyError.code` for scheduling and connection failures.

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.
