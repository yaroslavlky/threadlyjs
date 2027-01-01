# @threadlyjs/react

## 0.6.0

### Patch Changes

- @threadlyjs/core@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [6c2af2d]
  - @threadlyjs/core@0.5.0

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

### Patch Changes

- Updated dependencies
  - @threadlyjs/core@0.4.0

## 0.3.0

### Patch Changes

- @threadlyjs/core@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies
  - @threadlyjs/core@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [bc49895]
  - @threadlyjs/core@0.1.1

## 0.1.0

### Minor Changes

- Provide experimental hooks for worker tasks, reducers and shared snapshots in React 18.2 and 19.

### Patch Changes

- Updated dependencies
  - @threadlyjs/core@0.1.0

## 0.1.0-alpha.1

### Patch Changes

- Updated dependencies
  - @threadlyjs/core@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.

### Patch Changes

- Updated dependencies
  - @threadlyjs/core@0.1.0-alpha.0
