---
title: Threads
description: What happens to arguments, return values and recursive calls in a worker.
---

A task describes work that can run in a separate JavaScript environment. Its local variables and module instances belong to that environment.

## Calls and results

The [thread()](../../api/thread/) wrapper submits one job per call. Arguments cross a message boundary. A returned promise resolves to the worker's awaited result or rejects on error. Several calls can finish in a different order than they started.

## Recursion

A named recursive function can call itself inside one worker. Recursively scheduling a separate job for every step could exhaust the queue and is outside the transform.
