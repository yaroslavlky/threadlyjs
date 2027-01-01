# @threadlyjs/browser

## 0.6.0

### Patch Changes

- @threadlyjs/runtime@0.6.0
  - @threadlyjs/scheduler@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [eb37043]
- Updated dependencies [6e7bd46]
  - @threadlyjs/scheduler@0.5.0
  - @threadlyjs/runtime@0.5.0

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

### Patch Changes

- Updated dependencies
  - @threadlyjs/runtime@0.4.0
  - @threadlyjs/scheduler@0.4.0

## 0.3.0

### Minor Changes

- b27f79f: Run classic scripts and ES modules in a dedicated classic browser worker. Use worker-local network and file APIs, parse detached HTML and subscribe to page events, animation frames and observers through the shared DOM bridge. The default worker type remains module. Event delivery requires an explicit grant.

### Patch Changes

- Updated dependencies [b27f79f]
  - @threadlyjs/runtime@0.3.0
  - @threadlyjs/scheduler@0.3.0

## 0.2.0

### Minor Changes

- Support `instanceof` checks for common DOM interfaces and detached images in write-enabled views. Release temporary session references after collection and complete teardown even when an unsubscribe hook throws.

- Use a dynamic DOM proxy for inline tasks, explicit handles and dedicated sessions. Support nested object references, collections, layout snapshots, optional writes and passive element events.

- Route dedicated session traffic through a private message port and bound the number of events awaiting delivery.

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- Updated dependencies
  - @threadlyjs/runtime@0.2.0
  - @threadlyjs/scheduler@0.2.0
