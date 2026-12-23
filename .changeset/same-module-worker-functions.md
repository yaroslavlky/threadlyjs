---
'@threadlyjs/compiler': minor
'@threadlyjs/unplugin': minor
---

Extract eligible same-module functions and their dependencies for tasks, actors and React hooks. Pass a top-level function directly to `thread(fn)` or call it from an inline task. Diagnostics identify the dependency that prevents extraction.

Follow immutable local function aliases. Validate resolved worker imports and emitted assets in bundler adapters to catch host initialization through aliases, re-exports and chunk grouping. Standalone compilation retains the relative import check.
