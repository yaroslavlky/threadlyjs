---
title: How a task runs
description: Trace a function from the host queue to a worker and back, including the registration handshake and failures.
---

Take `sum([3, 5])` from the [quick start](../../getting-started/quick-start/). The host is the JavaScript environment that calls `sum`. It owns the promise and the queue. A worker runs the function in a separate environment with its own globals.

## Two ways to register the same work

When you write `thread(fn)`, the [compiler](../compiler-pipeline/) generates a worker module and replaces the inline function on the host with a reference to it. In a [handwritten worker](../../getting-started/registered-workers/), you choose a key such as `sum@1` and call `register` yourself. Both routes give the host a module URL or factory and a lookup key. No function source travels with the call.

## Follow one invocation

```text
Host                                        Worker
sum([3, 5])
  → check capacity, snapshot [3, 5]
  → queue job, select a worker
  ← ready (version, keys)                   load module, register handlers
  → run (id, key, input)                    look up key, call sum([3, 5])
  ← result (id, 8)                          return 8
  → resolve promise, free slot
```

1. **Submit.** The default pool starts on demand. The scheduler checks its capacity and snapshots the arguments before returning control to the caller. Changing the original array now cannot change this job.
2. **Choose a worker.** The scheduler takes the oldest queued job and prefers an idle worker that already has the right module. A new worker must send `ready` first. A reused connection skips that handshake.
3. **Dispatch.** The connection checks the registry key and assigns a request ID. The worker decodes the arguments and awaits the handler. Each connection has at most one call in flight.
4. **Reply.** The host matches the response ID to the pending promise. A returned value resolves it and a handler error rejects it. Once the slot is available the scheduler can send another job.

The [shared counter](../../concepts/atomic-operations/) follows the same path. Instead of copying a number, the host sends a descriptor for the record. The worker builds a local view over the same bytes. Changes can be visible **before** the reply arrives.

## Which package does what?

| Package                                                                                             | Responsibility                                                        |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [@threadlyjs/core](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/core/src)           | Binds tasks, encodes arguments and owns the default pool.             |
| [@threadlyjs/scheduler](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/scheduler/src) | Owns the queue, worker slots, request protocol and cancellation.      |
| [@threadlyjs/runtime](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/runtime/src)     | Starts browser or Node.js workers and transports messages.            |
| [@threadlyjs/memory](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/memory/src)       | Defines layouts, validates shared views and synchronizes access.      |
| [@threadlyjs/compiler](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/compiler/src)   | Analyzes captures and emits host and worker modules with source maps. |
| [@threadlyjs/unplugin](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/unplugin/src)   | Connects the compiler to the bundler and resolves worker assets.      |
| [@threadlyjs/react](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/react/src)         | Ties jobs, actors and state subscriptions to the component lifetime.  |

## If the worker exits

A worker may increment the counter and crash before sending its reply. Retrying automatically could count the same item twice. Threadly rejects the pending call and leaves the retry decision to you. See [cancellation and recovery](../runtime/) and the [memory model](../memory-model/).
