---
'@threadlyjs/core': minor
---

Use `task.run(args, options)` or `pool.run(task, args, options)` with inline and registered tasks. Both support deadlines, cancellation and buffer transfer. Inspect `pool.stats()` for occupancy and `ThreadlyError.code` for scheduling failures. Mark actor bindings as experimental.
