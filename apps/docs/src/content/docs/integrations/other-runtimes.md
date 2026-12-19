---
title: Other runtimes
---

**Exploratory.** Bun and Deno are future targets. A global named `Worker` does not establish support for every required operation.

## Capability checks

For each host, run the transport tests for ESM resolution, structured clone, transfer detachment, shared bytes, startup errors and termination. Exercise Deno permissions and Bun's build hooks separately.

An optional same-thread execution mode would need explicit selection. It would have different responsiveness and isolation properties from worker execution.
