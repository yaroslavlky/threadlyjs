---
'@threadlyjs/core': patch
'@threadlyjs/scheduler': patch
---

Reduce ordinary task codec allocations without changing the protocol or shared-handle semantics. Add an optional pool `startupTimeoutMs` for worker modules with slow initialization; the default remains 10 seconds, and task deadlines stay independent.
