---
title: Troubleshooting
description: Diagnose missing transforms, worker startup failures, full queues and unavailable shared memory.
---

## Inline thread() requires the Threadly compiler

The runtime received the original function. Check that the [Threadly adapter](../../getting-started/quick-start/) runs on the file that contains the task, and use named imports from `@threadlyjs/core`. Restart the dev server or rebuild after editing the config. For standalone scripts, see [Node.js without a bundler](../../integrations/node/). If you own the worker module, you can [register the function](../../getting-started/registered-workers/) directly.

## Unknown task or worker startup timed out

Check the worker URL first. In the browser, inspect the Network panel for a 404, an HTML fallback or a blocked script. The worker must load its dependencies and register its handlers. For `Unknown task`, compare the entry key with the worker's registry. Deploy generated files together and check for a stale cached bundle.

## Worker queue is full

Count outstanding calls across all users of the pool. A loop calling `thread` tasks inside `Promise.all` can submit thousands before the first result arrives. Use [parallel()](../../api/parallel/) with a limit that leaves room for other callers. A larger queue also holds more input snapshots in memory.

## The browser cannot create a shared record

Check [the page and response headers](../../getting-started/requirements/). Vite's development headers do not follow your static files to production. When progress is all you need, configure [message mode](../../integrations/react/) explicitly.

## My buffer is empty after cancellation

A transferred buffer changes ownership at submission. Cancellation cannot return it. Omit `transfer` if the caller needs its original data for a retry. See [pool options](../../api/pool/).
