---
title: Node.js
---

**Planned first server runtime.** The adapter will target `node:worker_threads` with built ES modules. A static entry should run without a TypeScript loader.

## Entry and lifetime

Resolve the worker file relative to the importing module with `import.meta.url`. The entry uses `parentPort` to announce readiness. The host must handle both error and exit events without rejecting twice.

Idle workers should let a command-line process exit. The first example will test explicit shutdown and normal process exit separately. Loader support is a later experiment.
