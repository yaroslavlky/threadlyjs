---
title: Threadly concepts
description: Understand tasks, workers, pools, captures, transfers and shared memory through one order search.
---

A visitor enters `777` in a search field. The page needs a count from a million order IDs. The input stays on the page, the scan runs in a worker and a promise brings back the count.

```ts title="count.threadly.ts"
import { thread, shutdown } from '@threadlyjs/core'

const limit = 1_000_000
const countOrders = thread((query: string) => {
  let matches = 0
  for (let id = 1; id <= limit; id++) {
    if (String(id).includes(query)) matches++
  }
  return matches
})

try {
  console.log(await countOrders('777')) // 3700
} finally {
  await shutdown()
}
```

This one-shot example uses the [build plugin](../quick-start/). In a search UI, reuse the task across edits and shut down the default pool when the application is finished.

## Where the code runs

- **Host** means the JavaScript environment that submits the call. Here the browser page owns the input field. A Node.js server can also be the host.
- A **worker** is a separate JavaScript environment with its own globals and module instances. A browser worker cannot reach the page's DOM. Pass the query string instead of the input element.
- A **task** is a reusable typed function such as [countOrders](../../api/thread/). A **job** is one submission. Two calls to the same task may run on different workers.
- A **capture** comes from outside the callback. Threadly takes a snapshot of `limit` when binding the task. The **argument** `query` is supplied anew for each job. [Capture rules](../../guide/captures/)

## How the two sides agree

The **compiler** extracts the callback during the build. The host keeps an **entry**, a worker source and a registry key. The worker's **registry** maps the key to a handler. With handwritten modules, create both ends with [entry()](../../api/entry/) and [register()](../../api/register/).

**RPC** means remote procedure call. The host sends a request ID, a key and the input. The worker returns that ID with a result or error. The ID selects the promise to settle. The key selects the function to run.

## What happens during a burst

A **pool** reuses workers. A **slot** reserves room for one worker, including startup and retirement. The **scheduler** assigns jobs to slots. A **FIFO queue** holds waiting jobs in submission order. Completion order may differ.

If two workers are busy and one waiting place is occupied, the next call gets `QUEUE_FULL`. This is **backpressure**. Slow down the producer with [parallel()](../../api/parallel/). An **abort signal** requests cancellation. A **deadline** limits the time from submission, including the wait. [Cancellation](../../guide/cancellation/)

A **batch** groups calls into one job with one result array. **Pipelining** lets a busy worker receive one more eligible job in advance. It still runs one handler at a time. [Pool options](../../api/pool/)

## Who owns the data?

| Need                              | Choose                    | Consequence                                                                                        |
| --------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------- |
| Search by a small string          | Structured clone          | The worker gets a private copy.                                                                    |
| Hand off image pixels             | Transfer                  | The sender's views detach. Use [transferResult()](../../api/transfer-result/) for the return trip. |
| Show a progress counter           | Shared handle             | Both sides see the same storage. Use [atomic.add()](../../api/atomic/) to increment safely.        |
| Keep a mutable index in one place | [Actor](../../api/actor/) | One dedicated worker owns the instance. Its mailbox serializes method calls.                       |

A **mutex** grants one participant at a time access to a critical section. All participants must follow the same locking rule. A **channel** passes values and a **barrier** waits for a group. In Threadly these last two work within one JavaScript environment. [Synchronization](../../api/synchronization/)

[Trace the search through the architecture](../../architecture/overview/) · [Choose a memory model](../../guide/data/)
