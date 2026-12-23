# @threadlyjs/scheduler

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
