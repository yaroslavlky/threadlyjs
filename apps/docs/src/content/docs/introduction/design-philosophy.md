---
title: Design philosophy
description: Why Threadly makes ownership, synchronization and resource limits explicit.
---

A call should be easy to read. A reader should also be able to tell where the work runs, what gets copied and who can change the data.

## Make ownership visible

Ordinary arguments are copied on submission. Explicit transfers move ownership of buffers. A shared record exposes the same bytes to every participant. If the browser disallows shared memory, requesting it should fail with an explanation.

## Keep synchronization explicit

Reading a field and writing it back leaves another worker time to intervene. The [atomic operations](../../concepts/atomic-operations/) give the update a single ordering point. Several field updates still require a separate consistency protocol.

## Keep the compiler optional

A static worker entry must be usable without a plugin. Inline code extraction adds convenience for a deliberately narrow set of closures. Ambiguous captures deserve an actionable build error.

## Bound the cost

Workers, queues and remote instances consume resources. The design calls for finite admission, explicit cleanup and errors that distinguish worker loss from an ordinary exception.
