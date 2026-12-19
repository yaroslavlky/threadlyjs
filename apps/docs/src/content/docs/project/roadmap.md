---
title: Roadmap
---

Threadly is in Phase 0. The sequence below describes engineering gates, with no release dates. The [engineering plan](https://github.com/yaroslavlky/threadly/blob/main/PLAN.md) tracks tasks and acceptance criteria.

## Foundation and execution

- **0 · Foundation.** Private packages, checks, documentation and deployment configuration.
- **1 · Runtime adapters.** Exchange real messages in Node and a browser, including startup failure and cleanup.
- **2 · Task execution.** Invoke registered modules and correlate each result or error with one request.
- **3 · Worker pools.** Bound admission and test cancellation, deadlines and worker loss.

## Integrated MVP

- **4 · Shared memory.** Validate fixed integer and boolean records under contention.
- **5 · Compiler.** Extract supported functions into static worker modules and verify Vite builds.
- **6 · Integration.** Run the same proposed API in Node and browser examples before stabilizing signatures.

## Later milestones

- **7 · Actors.** Bind each instance to a worker and serialize method calls.
- **8 · Advanced memory.** Explore more field types, fixed arrays, locking and subscriptions.
- **9 · Shared heap.** Evaluate dynamic allocation and safe reclamation. Research may lead to deferral.
- **10 · Ecosystem.** Validate additional bundlers, runtimes and framework integrations independently.
