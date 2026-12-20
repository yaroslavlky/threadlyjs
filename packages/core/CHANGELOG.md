# @threadlyjs/core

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
