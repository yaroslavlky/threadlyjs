# @threadlyjs/memory

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.1

No changes in this release.

## 0.1.0

### Minor Changes

- Share Int32 records and JSON snapshots, observe changes and coordinate writers with a mutex.

### Patch Changes

- Mark fixed layouts and their descriptors as experimental in TypeScript declarations.

## 0.1.0-alpha.1

### Patch Changes

- Mark fixed layouts and their descriptors as experimental in TypeScript declarations.

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.
