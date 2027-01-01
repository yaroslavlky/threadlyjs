---
title: Pass data to a worker
description: Choose between copying a value, transferring a buffer and sharing updates.
---

Start with an ordinary argument. The worker gets a private copy. If the data is large or changes often, decide who needs it after submission.

| Who needs the data?                | How to send it                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Both sides need independent copies | Pass ordinary strings, arrays or records.                                                            |
| Only the worker needs the bytes    | Use `task.run([bytes], { transfer: [bytes.buffer] })`.                                               |
| Workers edit nested data           | Pass [shared()](../api/shared.md). Use `shared.transaction()` to update related fields together.     |
| Several workers update a counter   | Pass [fixed({ count: 'i32' })](../api/fixed.md) and increment with [atomic.add()](../api/atomic.md). |
| Readers need a consistent document | Use [shared.json()](../api/shared-json.md). Each `read()` returns a private snapshot.                |
| One worker owns a mutable index    | Send commands to an [actor](../api/actor.md).                                                        |

## Move a buffer once

Try the [pool example](../api/pool.md) with the [registered worker](../getting-started/registered-workers.md). It prints `8 0`. The worker sums the bytes to 8. The caller sees a buffer of length 0 because submission detached it, even if the job is still queued.

Every view of that buffer detaches. If you only need to send a small slice, copy it into its own buffer first. Keep a copy for retries because [cancellation](cancellation.md) cannot restore ownership.

## Send only what changes

The [order filter](../integrations/vite.md) generates data inside the worker. Each search sends a query string and returns a summary. For other large inputs, try splitting the data into independent batches and limiting concurrent submissions with [parallel()](../api/parallel.md).

## Diagnose an invalid payload

Functions, DOM nodes and promises cannot be cloned. Pass plain data. If a task needs a live page value, see [DOM access](../integrations/browser.md).

Use `run({ state, query })` to send a shared handle alongside a private query. Plain objects, arrays, maps and sets can contain handles in arguments and results. The container is copied. Only the handles refer to the same live state. Avoid getters and custom classes in these mixed messages. Deploy matching host and worker builds together. Browsers need [isolation headers](../getting-started/requirements.md).

When a transfer list accompanies a nested handle or [shared graph](../api/shared.md), the bytes are snapshotted at submission, but the originals detach only immediately before posting to a compatible worker. Leave them untouched while the request is pending. Rejection before that point leaves the originals attached; failure afterward, including a failed post, cannot restore them.

## Transfer a result buffer

Call [transferResult()](../api/transfer-result.md) inside the task and return a value that references the buffer. List each buffer once.

```ts
import { thread, transferResult } from '@threadlyjs/core'

const fill = thread((size: number) => {
  const bytes = new Uint8Array(size).fill(42)
  transferResult(bytes.buffer)
  return bytes
})
```

The worker's views detach when it sends the reply. A batch sends one combined reply. Keep the default copy if the worker will need the data again.
