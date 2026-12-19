---
title: Worker lifecycle
description: How workers start, accept tasks and respond to cancellation in Node.js and the browser.
---

`@threadlyjs/scheduler` owns scheduling and a small transport contract. Adapters start workers, deliver messages, report failures and release resources.

## Startup

The browser adapter creates a module Worker. The Node adapter resolves a built file URL and uses `worker_threads`. A worker must announce the protocol version and registry keys before the pool admits work to it.

The startup timeout is 10 seconds. An invalid protocol message closes the connection. The request ID belongs to one connection, so a reply from an old worker cannot resolve a call sent to its replacement.

## Data ownership

A normal submission snapshots cloneable arguments. Transferring an ArrayBuffer detaches the sender's buffer, including when a queued job is subsequently cancelled. A shared descriptor instead keeps the backing storage accessible to both sides.

## Cancellation and recovery

An AbortSignal can withdraw a queued task immediately. A tight loop cannot handle an incoming cancellation message until it yields. The pool may have to terminate the worker and discard its generation. Late replies must never complete a different request.

Read `taskSignal()` inside an active worker task and pass it to an operation that accepts an `AbortSignal`. A queued task has no running handler to notify. For active work, the caller's promise rejects on cancellation. After a successful stop request, the pool allows 50 ms for the handler to settle before retiring the worker. A worker being retired still occupies its slot.

A [task deadline](../../api/pool/) includes cloning and queue time. It can expire before the worker starts. Keep retries safe by separating calculations from writes to external systems.
