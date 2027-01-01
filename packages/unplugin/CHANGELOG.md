# @threadlyjs/unplugin

## 0.6.0

### Patch Changes

- Updated dependencies [6c6e666]
  - @threadlyjs/compiler@0.6.0

## 0.5.0

### Patch Changes

- @threadlyjs/compiler@0.5.0

## 0.4.0

### Minor Changes

- Use `shared(initial)` for live nested data, including arrays, maps, cycles and typed views. Take private snapshots with `shared.snapshot`, publish related edits with `shared.transaction` and release the owner with `shared.close`. Workers, pools, actors and compiler captures preserve nested shared references.

  **Breaking change.** Numeric shared fields now use JavaScript Number semantics. For native wrapping Int32 counters, migrate to `fixed({ count: 'i32' })`. Direct graph access may throw `BusyError`. Rebuild both ends of a worker connection together. React can subscribe with `useSharedSnapshot`. Reusable binary frames are opt-in through `pool({ sharedFrames: true })`.

### Patch Changes

- Updated dependencies
  - @threadlyjs/compiler@0.4.0

## 0.3.0

### Minor Changes

- b27f79f: Accept `dom: { events: true }` in browser builds to enable scoped page event and observer subscriptions in tasks. The default remains off.
- 55b2cc9: Extract eligible same-module functions and their dependencies for tasks, actors and React hooks. Pass a top-level function directly to `thread(fn)` or call it from an inline task. Diagnostics identify the dependency that prevents extraction.

  Follow immutable local function aliases. Validate resolved worker imports and emitted assets in bundler adapters to catch host initialization through aliases, re-exports and chunk grouping. Standalone compilation retains the relative import check.

### Patch Changes

- Updated dependencies [b27f79f]
- Updated dependencies [55b2cc9]
  - @threadlyjs/compiler@0.3.0

## 0.2.0

### Minor Changes

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- Updated dependencies
  - @threadlyjs/compiler@0.2.0

## 0.1.1

### Patch Changes

- @threadlyjs/compiler@0.1.1

## 0.1.0

### Minor Changes

- Build worker modules with Vite, Webpack, Rspack, Rollup, Rolldown and esbuild.

### Patch Changes

- Apply isolation headers before Vite cache validation so WebKit can load the same worker URL in parallel.
- Updated dependencies
  - @threadlyjs/compiler@0.1.0

## 0.1.0-alpha.1

### Patch Changes

- Apply isolation headers before Vite cache validation so WebKit can load the same worker URL in parallel.
- @threadlyjs/compiler@0.1.0-alpha.1

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.

### Patch Changes

- Updated dependencies
  - @threadlyjs/compiler@0.1.0-alpha.0
