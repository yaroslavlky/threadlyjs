---
title: Worker pools
description: How a pool reuses workers and handles a full queue or a lost worker.
---

A pool reuses workers across submissions. This spreads startup cost over multiple jobs without creating a worker for every function call.

## Admission

Each worker runs one task at a time. When every slot is busy, accepted jobs wait in a bounded queue. New work beyond the limit receives an overload error so the caller can slow down.

For example, with `size: 2` and `maxQueue: 1`, two jobs can occupy workers and one can wait. If all three are still outstanding, the fourth call rejects with `Worker queue is full`. For long lists, use [parallel()](../../api/parallel/) to limit submissions instead of starting everything with `Promise.all`.

## Failure and shutdown

A deadline includes queue time. Cancelling a running job cannot undo writes already made. A lost worker may be replaced, but retrying its job could duplicate side effects. The [pool()](../../api/pool/) contract includes explicit shutdown.
