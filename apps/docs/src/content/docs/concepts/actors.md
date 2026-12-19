---
title: Actors
description: When to keep state in a dedicated worker and how the actor mailbox orders calls.
---

**Experimental.** An actor keeps a class instance inside one worker. Calls travel to that worker, allowing its private fields to stay local.

## Sequential processing

The mailbox waits for an asynchronous method to settle before starting the next one. This simplifies instance updates but a slow method delays later callers.

## Lifetime

Creating a proxy reserves worker affinity. Disposing it drains accepted work and releases the instance. Losing the worker invalidates the proxy, since reconstructing a class would lose its state. See [actor()](../../api/actor/).
