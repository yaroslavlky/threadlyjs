# @threadlyjs/runtime

## 0.6.0

### Patch Changes

- @threadlyjs/scheduler@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [eb37043]
- Updated dependencies [6e7bd46]
  - @threadlyjs/scheduler@0.5.0

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.4.0

## 0.3.0

### Minor Changes

- b27f79f: Pass an `AbortSignal` to browser worker service handlers so they can release subscriptions when the worker transport closes.

### Patch Changes

- @threadlyjs/scheduler@0.3.0

## 0.2.0

### Minor Changes

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- @threadlyjs/scheduler@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [bc49895]
  - @threadlyjs/scheduler@0.1.1

## 0.1.0

### Minor Changes

- Use module workers in browsers and Node.js with a common transport contract.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0

## 0.1.0-alpha.1

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.

### Patch Changes

- Updated dependencies
  - @threadlyjs/scheduler@0.1.0-alpha.0
