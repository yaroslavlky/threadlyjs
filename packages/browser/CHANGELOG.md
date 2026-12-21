# @threadlyjs/browser

## 0.2.0

### Minor Changes

- Use a dynamic DOM proxy for inline tasks, explicit handles and dedicated sessions. Support nested object references, collections, layout snapshots, optional writes and passive element events.

- Route dedicated session traffic through a private message port and bound the number of events awaiting delivery.

- Enable automatic, scoped page access for inline thread tasks with the optional dom compiler setting.

  Add revocable DOM handles for tasks, pools and actors through a browser runtime service. Support dedicated workers with synchronous DOM access, optional page events, trusted module loading and analytics forwarding.

### Patch Changes

- Updated dependencies
  - @threadlyjs/runtime@0.2.0
  - @threadlyjs/scheduler@0.2.0
