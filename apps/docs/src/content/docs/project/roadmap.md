---
title: Roadmap
---

The local preview covers module workers, bounded scheduling, shared records, JSON snapshots and compiler-assisted tasks. Node.js and Vite examples exercise the integrated API. The project is unpublished.

## Experimental features

Actors use dedicated workers and serialized mailboxes. Fixed schemas extend records with bounded text, arrays and floating-point fields. Channels and barriers currently coordinate tasks within one JavaScript isolate.

[React hooks](../../integrations/react/) run callbacks in module workers and publish snapshots to client components using shared memory or explicit messages. The React example filters one million generated orders. Comparing input latency, rendering and memory across React, manual workers and Threadly remains an experiment to run.

## Research and release gates

The heap experiment exposed a lifetime problem. Queued work can outlive a referenced block. Generation checks detect stale access but cannot retain the data. A public dynamic heap needs a solution for queued ownership, reclamation and worker loss.

Before a release, review the public types, test more browser engines, confirm hosted CI, resolve registry ownership and select a license.
