---
title: Roadmap
description: Experimental APIs, open questions about shared storage and plans for a stable release.
---

The public alpha covers module workers, bounded scheduling, shared records, JSON snapshots and compiler-assisted tasks. Node.js and Vite examples exercise the integrated API.

## Experimental features

Actors use dedicated workers and serialized mailboxes. Fixed schemas extend records with bounded text, arrays and floating-point fields. Channels and barriers currently coordinate tasks within one JavaScript isolate.

[React hooks](../../integrations/react/) run callbacks in module workers and publish snapshots to client components using shared memory or explicit messages. The React example filters one million generated orders.

[Browser frame-gap measurements](../../guide/performance/) now cover the same workload in a vanilla browser app with synchronous, native worker and Threadly modes. Comparing React rendering costs and memory across implementations remains open.

[Node.js workloads](../../guide/performance/#nodejs) now measure HTTP preview latency during a documentation build and batch time for SVG optimization.

## Research and release gates

The heap experiment exposed a lifetime problem. Queued work can outlive a referenced block. Generation checks detect stale access but cannot retain the data. A public dynamic heap needs a solution for queued ownership, reclamation and worker loss.

Version `0.1.0-alpha.1` adds [task controls](../../api/thread/) and [pool diagnostics](../../api/pool/). Declaration tests track application exports, experimental types and compiler bindings. Generated modules use `bindTask`, `bindActor` and `expose`. Upgrade the compiler and library together.

Before `0.1.0`, exercise alpha publishing through GitHub Actions, collect feedback on cancellation and error codes, then freeze the release candidate's public contract. Before `1.0.0`, verify backward compatibility through upgrades in consuming applications.

For [batches and pipelined dispatch](../../api/pool/), compare p95 latency and peak memory under mixed workloads before considering any change to the default one-call window.
