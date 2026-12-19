---
title: Worker pools
---

**Planned.** A pool reuses workers across submissions. This spreads startup cost over multiple jobs without creating a worker for every function call.

## Admission

Each worker runs one task at a time. When every slot is busy, accepted jobs wait in a bounded queue. New work beyond the limit receives an overload error so the caller can slow down.

## Failure and shutdown

A deadline includes queue time. Cancelling a running job cannot undo writes already made. A lost worker may be replaced, but retrying its job could duplicate side effects. The proposed [pool()](../../api/pool/) contract includes explicit shutdown.
