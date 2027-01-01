# @threadlyjs/core

## 0.6.0

### Patch Changes

- @threadlyjs/memory@0.6.0
  - @threadlyjs/runtime@0.6.0
  - @threadlyjs/scheduler@0.6.0

## 0.5.0

### Minor Changes

- 6c2af2d: Clarify when task and pool transfers detach buffers, including calls that need a compatible worker codec, and how to distinguish scheduler failures from remote exceptions.

### Patch Changes

- Updated dependencies [eb37043]
- Updated dependencies [6e7bd46]
  - @threadlyjs/scheduler@0.5.0
  - @threadlyjs/runtime@0.5.0
  - @threadlyjs/memory@0.5.0

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

### Patch Changes

- Updated dependencies
  - @threadlyjs/memory@0.4.0
  - @threadlyjs/runtime@0.4.0
  - @threadlyjs/scheduler@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [b27f79f]
  - @threadlyjs/runtime@0.3.0
  - @threadlyjs/memory@0.3.0
  - @threadlyjs/scheduler@0.3.0

## 0.2.0

### Minor Changes

- Use `isolation: 'dedicated'` with `task.run`, `pool.run` or `pool.batch` to isolate module state. Calls in one batch share the same fresh worker.

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- Updated dependencies
  - @threadlyjs/runtime@0.2.0
  - @threadlyjs/memory@0.2.0
  - @threadlyjs/scheduler@0.2.0

## 0.1.1

### Patch Changes

- bc49895: Reduce ordinary task codec allocations without changing the protocol or shared-handle semantics. Add an optional pool `startupTimeoutMs` for worker modules with slow initialization; the default remains 10 seconds, and task deadlines stay independent.
- Updated dependencies [bc49895]
  - @threadlyjs/scheduler@0.1.1
  - @threadlyjs/runtime@0.1.1
  - @threadlyjs/memory@0.1.1

## 0.1.0

### Minor Changes

- Post eligible tasks directly to ready workers and move private queue buffers on dispatch. Add opt-in one-call lookahead, ordered pool batches and explicit worker result transfers. Upgrade host and worker packages together.
- Run typed tasks in browser and Node.js workers with bounded scheduling.
- Use `task.run(args, options)` or `pool.run(task, args, options)` with inline and registered tasks. Both support deadlines, cancellation and buffer transfer. Inspect `pool.stats()` for occupancy and `ThreadlyError.code` for scheduling failures. Mark actor bindings as experimental.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0
  - @threadlyjs/memory@0.1.0
  - @threadlyjs/runtime@0.1.0

## 0.1.0-alpha.1

### Minor Changes

- Use `task.run(args, options)` or `pool.run(task, args, options)` with inline and registered tasks. Both support deadlines, cancellation and buffer transfer. Inspect `pool.stats()` for occupancy and `ThreadlyError.code` for scheduling failures. Mark actor bindings as experimental.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0-alpha.1
  - @threadlyjs/memory@0.1.0-alpha.1
  - @threadlyjs/runtime@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0-alpha.0
  - @threadlyjs/memory@0.1.0-alpha.0
  - @threadlyjs/runtime@0.1.0-alpha.0
