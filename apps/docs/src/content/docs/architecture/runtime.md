---
title: Runtime
---

**Proposed design.** Core owns scheduling and a small transport contract. Adapters start workers, deliver messages, report failures and release resources.

## Startup

A browser adapter would create a module Worker. The Node adapter would resolve a built file URL and use `worker_threads`. A worker must announce the expected protocol and registry revision before the pool admits work to it.

## Data ownership

A normal submission snapshots cloneable arguments. Transferring an ArrayBuffer detaches the sender's buffer, including when a queued job is subsequently cancelled. A shared descriptor instead keeps the backing storage accessible to both sides.

## Cancellation and recovery

An AbortSignal can withdraw a queued task immediately. A tight loop cannot handle an incoming cancellation message until it yields. The pool may have to terminate the worker and discard its generation. Late replies must never complete a different request.
