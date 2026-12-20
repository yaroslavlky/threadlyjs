# @threadlyjs/scheduler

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
