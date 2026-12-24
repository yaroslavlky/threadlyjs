---
title: Roadmap
description: Experimental APIs, open questions about shared storage and plans for a stable release.
---

Threadly `0.4.0` changes [shared()](../api/shared.md) to support nested data, cycles and transactions. Pass shared nodes inside arguments and results, including maps and sets. Use `useSharedSnapshot()` to render a graph in React.

**Upgrading from 0.3.** Update all `@threadlyjs` packages and rebuild your workers together. A shared counter now uses JavaScript numbers and can encounter `BusyError`. Choose [fixed()](../api/fixed.md) with an `i32` field for native Int32 arithmetic. Close graph roots after the final task or actor releases them.

## Compiler

The compiler now follows [same-module functions](../guide/captures.md#reuse-a-local-function) from tasks, actors and React hooks. Regression checks cover direct task references, recursion, initialization order and calls shared with the host.

The compiler follows local `const` aliases. Adapters check [worker dependencies and output chunks](../architecture/compiler-pipeline.md) for paths that would run host initialization again.

## Browser package

[DOM access](../integrations/browser.md) requires an isolated page and trusted code. Automatic access in `thread()` lasts for one call or batch. For more control, pass revocable handles to tasks, pools or actors.

Dedicated sessions load ES modules by default. A classic session can run trusted scripts and ES modules with a shared worker global and a private port. [Offline compatibility probes](https://github.com/yaroslavlky/threadlyjs/tree/main/tests/browser/compatibility) check specific startup and synthetic event behavior. Account-backed delivery, a second synchronous transport and sustained resource measurements remain open.

## Experimental features

Actors use dedicated workers and serialized mailboxes. Fixed schemas extend records with bounded text, arrays and floating-point fields. Channels and barriers currently coordinate tasks within one JavaScript isolate.

[React hooks](../integrations/react.md) run callbacks in module workers and publish snapshots to client components using shared memory or explicit messages. The React example filters one million generated orders.

[Browser frame-gap measurements](../guide/performance.md) now cover the same workload in a vanilla browser app with synchronous, native worker and Threadly modes. Comparing React rendering costs and memory across implementations remains open.

[Node.js workloads](../guide/performance.md#nodejs) now measure HTTP preview latency during a documentation build and batch time for SVG optimization.

## Research and release gates

Experimental [shared graphs](../api/shared.md) support cycles, nested mutation and transactions. Validate contention, collection and recovery under sustained load before relying on them in production. Compare [shared binary buffers](../api/pool.md) against native messaging before enabling them by default.

**Before `1.0.0`**, test upgrades in consuming applications. Check that the public declarations still match the generated modules and that the caller and worker agree on batching, pipelining and result transfers.

## Contract to validate before stabilization

| Area                           | Expected behavior                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| [Tasks](../api/thread.md)      | Keep the call signature and return one promise per call. Snapshot arguments on submission and ordinary captures at binding.        |
| [Pools](../api/pool.md)        | Reject overflow before taking buffers. Cancellation cannot return a detached buffer. Never replay a dispatched call after a crash. |
| [Shutdown](../api/shutdown.md) | The default pool, explicit pools and actors have independent lifetimes.                                                            |
| [Memory](../guide/data.md)     | Preserve the distinct visibility rules for copies, transfers and shared storage.                                                   |

Check these contracts when upgrading. Experimental APIs can still change. Pipelining remains off by default.

## Next release checks

Keep the public surface small while validating the [task](../api/thread.md) and [pool](../api/pool.md) contracts. The regression suite checks late stops and worker replacement across modules. Run the [mixed workload](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks#mixed-load-and-recovery) with both dispatch modes and compare p95, p99 and peak RSS on the same host. Review repeated runs and downstream compatibility before changing defaults.
