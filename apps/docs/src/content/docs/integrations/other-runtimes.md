---
title: Bun and Deno
description: Check which worker operations have been tested in Bun and Deno.
---

Start with a [registered worker](../getting-started/registered-workers.md) and test your application on its target runtime. The transport tests cover capability checks, cloning, buffer transfer, failure and termination. Full compiler and application support remains unverified.

## Host differences

- **Bun 1.3.11** uses its Node-compatible worker API. The experimental build hooks target Node.js. There is no public Bun bundler adapter.
- **Deno 2.9.9** uses module workers. You can restrict worker permissions separately. The test suite uses `--unstable-worker-options` to deny file reads inside the worker.
