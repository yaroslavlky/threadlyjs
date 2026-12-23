---
title: Threadly concepts
description: Follow a search from the first function call to the worker and back.
---

The [quick start](quick-start.md) counts orders that match a query. Here we move the search limit outside the function. What changes if the user searches again?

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

## Where the code runs

The **host** is the page or Node.js process that calls `countOrders`. The **worker** runs the loop in a separate JavaScript environment. It has its own globals and modules. For a search box, pass the text as an argument. Reading the input element directly would require [DOM access](../integrations/browser.md).

`countOrders` is a reusable [task](../api/thread.md). Each call creates a **job**. The task [captures](../guide/captures.md) `limit` when you define it, while each job gets its own `query`. In an app, keep the pool open between searches and call `shutdown()` once at the end.

## How the two sides agree

The compiler extracts the function and assigns it a key. The worker uses the key to find the function and returns the result or error with a request ID. That ID tells the host which promise to settle, even if a later search finishes first.

With [handwritten worker files](registered-workers.md), you supply the key yourself using `entry()` and `register()`.

## What happens during a burst

The [pool](../api/pool.md) reuses workers. With two busy workers and room for one waiting job, the third search waits and the fourth fails with `QUEUE_FULL`. For a search box, [cancel stale requests](../guide/cancellation.md). For a list of independent searches, use [parallel()](../api/parallel.md) to limit how many you submit at once.

## Who owns the data?

The query is small, so a private copy works well. For pixels you can give up, [transfer the buffer](../guide/data.md). For a progress counter that several workers increment, use [atomic.add()](../api/atomic.md). To keep a mutable index in one worker between searches, use an [actor](../api/actor.md).
