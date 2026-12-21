# @threadlyjs/browser

## 0.2.0

### Minor Changes

- Use a dynamic DOM proxy by default for enabled tasks, explicit handles and dedicated sessions. Support nested object references, collections, optional writes and passive element events. Select `mode: 'facade'` for the fixed API.

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- Updated dependencies
  - @threadlyjs/runtime@0.2.0
  - @threadlyjs/scheduler@0.2.0
