---
title: Roadmap
description: Experimental APIs, open questions about shared storage and plans for a stable release.
---

Threadly `0.2.0` covers module workers, bounded scheduling, shared records, JSON snapshots and compiler-assisted tasks. Node.js and Vite examples exercise the integrated API.

## Next compiler release

The compiler now follows [same-module functions](../../guide/captures/#reuse-a-local-function) from tasks, actors and React hooks. Regression checks cover direct task references, recursion, initialization order and calls shared with the host.

The compiler follows local `const` aliases. Adapters check [worker dependencies and output chunks](../../architecture/compiler-pipeline/) for paths that would run host initialization again.

## Browser package

The [`@threadlyjs/browser` package](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser) gives a trusted module worker synchronous access to selected DOM and browser APIs on a cross-origin isolated page. The optional `dom` compiler setting supplies scoped `window` and `document` bindings to inline tasks. The DOM proxy resolves nested objects, methods and collections dynamically. A task or batch can request a fresh worker with `isolation: 'dedicated'`. Pass an explicit, revocable DOM handle to a task, pool or actor. Dedicated sessions use a private `MessagePort` for Threadly calls and events. Scripts in one session share the same worker globals. Storage, cookies, passive events, module loading and call forwarding are opt-in. The [analytics demo](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/analytics) uses a local test module. Further work includes an alternative synchronous transport and compatibility tests with production analytics tags.

## Experimental features

Actors use dedicated workers and serialized mailboxes. Fixed schemas extend records with bounded text, arrays and floating-point fields. Channels and barriers currently coordinate tasks within one JavaScript isolate.

[React hooks](../../integrations/react/) run callbacks in module workers and publish snapshots to client components using shared memory or explicit messages. The React example filters one million generated orders.

[Browser frame-gap measurements](../../guide/performance/) now cover the same workload in a vanilla browser app with synchronous, native worker and Threadly modes. Comparing React rendering costs and memory across implementations remains open.

[Node.js workloads](../../guide/performance/#nodejs) now measure HTTP preview latency during a documentation build and batch time for SVG optimization.

## Research and release gates

The heap experiment exposed a lifetime problem. Queued work can outlive a referenced block. Generation checks detect stale access but cannot retain the data. A public dynamic heap needs a solution for queued ownership, reclamation and worker loss.

Version `0.1.0-alpha.1` adds [task controls](../../api/thread/) and [pool diagnostics](../../api/pool/). Declaration tests track application exports, experimental types and compiler bindings. Generated modules use `bindTask`, `bindActor` and `expose`. Upgrade the compiler and library together.

Version `0.1.0` adds batching, opt-in pipelining and result transfers. Upgrade both ends of a connection together. Before `1.0.0`, verify backward compatibility through upgrades in consuming applications.

## Contract to validate before stabilization

| Area                            | Expected behavior                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tasks](../../api/thread/)      | Keep the call signature and return one promise per call. Snapshot arguments on submission and ordinary captures at binding.                 |
| [Pools](../../api/pool/)        | Reject overflow before taking buffers. Cancellation cannot return a transfer after admission. Never replay a dispatched call after a crash. |
| [Shutdown](../../api/shutdown/) | The default pool, explicit pools and actors have independent lifetimes.                                                                     |
| [Memory](../../guide/data/)     | Preserve the distinct visibility rules for copies, transfers and shared storage.                                                            |

Check these contracts when upgrading. Experimental APIs can still change. Pipelining remains off by default.

## Next release checks

Keep the public surface small while validating the [task](../../api/thread/) and [pool](../../api/pool/) contracts. The regression suite checks late stops and worker replacement across modules. Run the [mixed workload](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks#mixed-load-and-recovery) with both dispatch modes and compare p95, p99 and peak RSS on the same host. Review repeated runs and downstream compatibility before changing defaults.
