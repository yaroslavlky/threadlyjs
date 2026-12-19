---
title: Shared memory
description: Compare copying, transferring buffers and sharing a record across workers.
---

Two workers normally get independent copies of ordinary objects. A shared record gives each worker a local wrapper around the same backing bytes.

## Choose how data crosses the boundary

| Mode                        | What the caller retains  | Example                                  |
| --------------------------- | ------------------------ | ---------------------------------------- |
| Copy (default)              | An independent original  | A list of search terms                   |
| [Transfer](../../api/pool/) | A detached buffer        | An image tile that only the worker needs |
| [Share](../../api/shared/)  | Access to the same bytes | A counter updated by several tasks       |

Pass a shared handle directly, for example `processTile(tile, progress)`. Threadly rejects handles nested in objects such as `processTile({ tile, progress })`. In a browser, check [isolation](../../getting-started/requirements/) before allocating shared memory.

## Fixed shape first

A progress record can reserve one Int32 slot for a percentage and another for a completion flag. The layout is fixed before publication. Adding properties and changing a field's type fail.

## Consistency

Atomic field access prevents a torn field read. Reading two fields separately may still combine values from different moments. Use a single writer and a publication rule or a suitable lock for a coherent snapshot.

See the [memory model](../../architecture/memory-model/) for descriptors and limits.
