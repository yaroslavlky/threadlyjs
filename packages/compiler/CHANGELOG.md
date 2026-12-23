# @threadlyjs/compiler

## 0.3.0

### Minor Changes

- b27f79f: Allow native worker network and file APIs in extracted tasks. Enable passive page events, animation frames and observer callbacks for automatic DOM tasks with `dom: { events: true }`.
- 55b2cc9: Extract eligible same-module functions and their dependencies for tasks, actors and React hooks. Pass a top-level function directly to `thread(fn)` or call it from an inline task. Diagnostics identify the dependency that prevents extraction.

  Follow immutable local function aliases. Validate resolved worker imports and emitted assets in bundler adapters to catch host initialization through aliases, re-exports and chunk grouping. Standalone compilation retains the relative import check.

## 0.2.0

### Minor Changes

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

## 0.1.1

No changes in this release.

## 0.1.0

### Minor Changes

- Extract inline tasks and actors into paired host and worker modules with source maps.

## 0.1.0-alpha.1

No changes in this release.

## 0.1.0-alpha.0

### Minor Changes

- Initial public alpha of Threadly under the `@threadlyjs` scope.
