# @threadlyjs/unplugin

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
