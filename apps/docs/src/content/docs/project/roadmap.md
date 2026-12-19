---
title: Roadmap
description: Experimental APIs, open questions about shared storage and plans for a stable release.
---

The public alpha covers module workers, bounded scheduling, shared records, JSON snapshots and compiler-assisted tasks. Node.js and Vite examples exercise the integrated API.

## Experimental features

Actors use dedicated workers and serialized mailboxes. Fixed schemas extend records with bounded text, arrays and floating-point fields. Channels and barriers currently coordinate tasks within one JavaScript isolate.

[React hooks](../../integrations/react/) run callbacks in module workers and publish snapshots to client components using shared memory or explicit messages. The React example filters one million generated orders.

[Browser frame-gap measurements](../../guide/performance/) now cover the same workload in a vanilla browser app with synchronous, native worker and Threadly modes. Comparing React rendering costs and memory across implementations remains open.

## Research and release gates

The heap experiment exposed a lifetime problem. Queued work can outlive a referenced block. Generation checks detect stale access but cannot retain the data. A public dynamic heap needs a solution for queued ownership, reclamation and worker loss.

Before a stable release, review the public types, test more browser engines and verify the release workflow on GitHub Actions.
