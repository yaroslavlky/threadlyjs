---
title: Troubleshooting
description: Diagnose missing transforms, worker startup failures, full queues and unavailable shared memory.
---

## Inline thread() requires the Threadly compiler

The original function reached the runtime. Check these three things first.

1. Import `thread` by name from `@threadlyjs/core`.
2. Make sure the [build plugin](../getting-started/quick-start.md) processes the file containing `thread()`.
3. Restart the dev server or rebuild after editing the config.

For standalone scripts, use the [Node.js loader](../integrations/node.md) or [register a worker](../getting-started/registered-workers.md) yourself.

## Unknown task or worker startup timed out

**`Worker startup timed out`** means the worker never announced its handlers in time. Open the browser’s Network panel and check the worker URL. Look for a 404, an HTML fallback or a blocked script. Check that the worker can load its imports and reach `register()`.

**`Unknown task`** means the worker loaded but did not advertise that key. Compare the key in `entry()` with the key in `register()`, including the version suffix. For generated workers, deploy both files from one build and check for a stale cached bundle.

## Worker queue is full

Check `workers.stats()` for `active` and `queued` across the whole [pool](../api/pool.md). `Promise.all(items.map(run))` submits the entire list before the first result arrives. Use [parallel()](../api/parallel.md) with a limit that leaves room for other callers. A larger queue also keeps more input snapshots in memory.

## The browser cannot allocate shared memory

In the page console, check that `crossOriginIsolated` is `true` and `typeof SharedArrayBuffer` is `"function"`. If either check fails, inspect the [page headers](../getting-started/requirements.md). Set them on the production server or CDN too. The Vite dev server only controls local responses.

For progress updates in React, you can explicitly choose [message mode](../integrations/react.md).

## My buffer is empty after cancellation

An ordinary transfer detaches the original buffer at submission. A transfer with a graph or nested shared handle detaches just before posting to a compatible worker. Cancellation cannot return a detached buffer. Omit `transfer` if the caller needs its original data for a retry. See [pool options](../api/pool.md).
