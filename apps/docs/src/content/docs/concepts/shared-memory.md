---
title: Shared memory
---

**Planned.** Two workers normally get independent copies of ordinary objects. A shared record would give each worker a local wrapper around the same backing bytes.

## Fixed shape first

A progress record can reserve one Int32 slot for a percentage and another for a completion flag. The layout is fixed before publication. Adding properties and changing a field's type would fail.

## Consistency

Atomic field access prevents a torn field read. Reading two fields separately may still combine values from different moments. Use a single writer and a publication rule or a suitable lock for a coherent snapshot.

See the [memory model](../../architecture/memory-model/) for descriptors and limits.
