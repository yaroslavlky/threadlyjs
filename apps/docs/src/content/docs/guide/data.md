---
title: 'Pass data to a worker'
---

Start with an ordinary argument. Move large buffers once the caller can give up ownership. Choose shared memory only when several contexts need to see the same updates.

| Need                                    | How                                                                                                   | What the caller retains                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Send options, records or a small result | Pass structured-cloneable values                                                                      | Original objects. Worker changes stay in its copy.               |
| Hand off pixels or binary input         | List the backing buffer in `task.run([bytes], { transfer: [bytes.buffer] })`                          | A detached buffer, including while queued or after cancellation. |
| Keep a shared counter or flag           | Pass [shared()](../../api/shared/) directly and use [atomic](../../api/atomic/) for read–modify–write | A local view over the same bytes.                                |
| Publish one consistent document         | Pass [shared.json()](../../api/shared-json/) directly and call `update()`                             | A handle. Each `read()` gives a private snapshot.                |
| Keep mutable state in one worker        | Send commands to an [actor](../../api/actor/)                                                         | An async method proxy.                                           |

## Move a buffer once

Run the [pool example](../../api/pool/) with the [registered worker](../../getting-started/registered-workers/). It prints `8 0` because the worker sums the bytes and submission detaches the caller's buffer. Every view of that buffer detaches. If you hold a small slice of a larger allocation, copy the slice into its own buffer before transfer. Use a copy when the caller must retry.

## Send only what changes

Keep the dataset in the worker when possible. The [order filter](../../integrations/vite/) creates the data there and sends a query string. Aggregate in the worker if the UI only needs counts. Use [parallel()](../../api/parallel/) for independent batches and keep its active calls within the pool's capacity.

## Diagnose an invalid payload

Functions, DOM nodes and promises are not structured-cloneable. Send data properties and plain records when prototypes or getters would otherwise carry behavior. Threadly handles such as `shared()`, `fixed()` and `mutex()` must be separate, top-level arguments. For example, `run(state)` preserves the handle and `run({ state })` rejects with `TypeError: Pass shared handles as direct arguments`. The browser needs [isolation headers](../../getting-started/requirements/) for shared memory. Take the same [lock](../../api/synchronization/#mutex) in readers and writers when multiple fields must agree.

## Transfer a result buffer

Call `transferResult` inside a task. List each buffer once and return data referencing it. All worker views detach when the reply is posted. For a batch, this happens on the combined reply. Keep the default copy if later calls need the worker's data.

```ts
import { thread, transferResult } from '@threadlyjs/core'

const fill = thread((size: number) => {
  const bytes = new Uint8Array(size).fill(42)
  transferResult(bytes.buffer)
  return bytes
})
```
