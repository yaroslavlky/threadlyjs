# @threadlyjs/runtime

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
