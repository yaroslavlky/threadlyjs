---
title: Troubleshooting
description: Diagnose missing transforms, worker startup failures, full queues and unavailable shared memory.
---

## Inline thread() requires the Threadly compiler

The runtime received the original function. For Node.js, check that the filename ends in `.threadly.ts` or another [supported suffix](../../integrations/node/) and run with `--import @threadlyjs/compiler/register`. For Vite, load the [plugin](../../integrations/vite/) and restart the dev server. Use named imports from `@threadlyjs/core`. If you control the worker module, [register the function](../../getting-started/registered-workers/) instead.

## Unknown task or worker startup timed out

Check the worker URL first. In the browser, inspect the Network panel for a 404, an HTML fallback or a blocked script. The worker must load its dependencies and register its handlers. For `Unknown task`, compare the entry key with the worker's registry. Deploy generated files together and check for a stale cached bundle.

## Worker queue is full

Count outstanding calls across all users of the pool. A loop calling `thread` tasks inside `Promise.all` can submit thousands before the first result arrives. Use [parallel()](../../api/parallel/) with a limit that leaves room for other callers. A larger queue also holds more input snapshots in memory.

## The browser cannot create a shared record

Check [the page and response headers](../../getting-started/requirements/). Vite's development headers do not follow your static files to production. When progress is all you need, configure [message mode](../../integrations/react/) explicitly.

## My buffer is empty after cancellation

A transferred buffer changes ownership at submission. Cancellation cannot return it. Omit `transfer` if the caller needs its original data for a retry. See [pool options](../../api/pool/).
