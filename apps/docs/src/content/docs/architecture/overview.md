---
title: Overview
---

The design separates the work of defining a task from the work of executing it. Both an explicit module export and an extracted function reach the same registry.

## From call to result

1. The `@threadlyjs/core` facade selects a runtime and binds an entry ID.
2. `@threadlyjs/scheduler` checks capacity, assigns a request ID and queues the job.
3. `@threadlyjs/runtime` sends the encoded arguments to a ready worker.
4. The worker looks up the registered export and awaits it.
5. The host matches the response to the pending promise and releases the worker slot.

If a worker exits after writing shared data, the host cannot safely assume the task had no effect. It must report the loss and leave any retry decision to the caller.

## Independent memory layer

`@threadlyjs/memory` owns layouts, shared descriptors and synchronization. A hand-written worker should be able to reconstruct a record without the compiler or scheduler. See the [memory model](../memory-model/).

## Build-time packages

`@threadlyjs/compiler` analyzes lexical bindings and generates modules. `@threadlyjs/unplugin` connects that output to the bundler, starting with Vite. Neither should load during normal task execution.

Read the [runtime design](../runtime/) or the [implementation roadmap](../../project/roadmap/).
