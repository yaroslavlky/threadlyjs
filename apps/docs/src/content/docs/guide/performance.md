---
title: Performance
description: Measure browser frame gaps, server response time and the cost of sending small tasks.
---

Choose the delay your users notice. On a page, compare frame gaps while a search runs. On a server, time a request while another job is busy. For offline work, time the whole batch.

## Browser responsiveness

The [order filter](../integrations/vite.md#compare-the-worker-interfaces) found 3,700 matches for `777` among a million IDs. Threadly returned the count 23 ms later than the main thread. The browser could draw frames much sooner during the search.

| Execution         | Time to result | Longest frame gap |
| ----------------- | -------------: | ----------------: |
| Main thread       |       136.0 ms |          139.6 ms |
| Native Web Worker |       133.1 ms |           24.3 ms |
| Threadly          |       159.0 ms |           24.1 ms |

Both columns show medians over 20 runs per mode after a warm-up, rotating the order. The production Vite build ran without isolation. We measured the longest interval between `requestAnimationFrame` callbacks through the frame after the result. Actual input latency also depends on rendering and event delivery.

The worker received a query string and returned a summary. [Copying a large dataset](data.md) on every edit can change the outcome.

## Node.js

### Serve a preview during a build

A documentation server highlights 644 Lodash files to build 41 pages. At the start of each build, a client requests a preview of `filter.js`. The main thread always renders the preview.

| Build mode          | Preview during build | Full build |
| ------------------- | -------------------: | ---------: |
| Main thread         |           2,124.5 ms | 2,066.5 ms |
| Node worker_threads |              28.6 ms |   954.0 ms |
| Threadly            |              37.4 ms |   915.6 ms |
| Piscina             |              25.7 ms |   893.1 ms |

With any of the three worker pools, the server started handling the request before the build finished in all 12 rounds. The main-thread build delayed the request every time. Preview time includes reading the entire response. Test sustained traffic separately.

### Keep the renderer

The [benchmark](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/workloads/build.threadly.mjs) reuses the same `processFile` function and keeps `await build(files)` at the call site.

```js
import { pool, thread } from '@threadlyjs/core'
import processFile from './process-file.mjs'

const processInWorker = thread((file) => processFile(file))
const workers = pool({ size: 4, maxQueue: 1024, idleMs: 300_000 })

export async function build(files) {
  return Promise.all(files.map((file) => workers.run(processInWorker, [file])))
}

export const close = () => workers.close()
```

Use the [Node compiler](../integrations/node.md) and call `close()` when the service stops. If the batch can exceed the queue limit, [bound the number of submissions](../api/parallel.md).

### Optimize a batch of SVGs

For 271 flags optimized with SVGO, median batch times were 6.91 s on the main thread, 6.97 s with native workers, 6.40 s with Threadly and 4.65 s with Piscina. Threadly ranged from 4.75 s to 7.63 s. Four measured rounds are too few to rank the pools reliably.

### Reproduce the measurements

Run these [workloads](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks#application-workloads) from the repository root. Each pool used four workers, with three warm-up rounds and rotating mode order.

```sh
pnpm build
node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs preview
THREADLY_BENCH_SAMPLES=4 node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs svg
```

## Worker startup and messaging

Reuse the pool. In the [recorded run](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/results/c6eea0d.json), the median first empty call with Threadly took 843 ms in Node.js and 388 ms in isolated Chromium. Subsequent calls took 194 µs and 110 µs respectively. Measure cold and warm calls separately.

## Dispatch and batching

Two warm Node.js workers processed 1,024 additions in 2,144 ms as individual calls or 54 ms as 16 batches of 64. These are medians across seven rounds. When the arithmetic takes less time than the messages, try [pool.batch()](../api/pool.md).

## Pool size, queues and memory

Try one, two and four workers. On this machine the short CPU test peaked at two Threadly workers in Node.js and one in Chromium. Limit the queue too. Every queued input snapshot takes memory.

## Codec optimization and Jimp

Measure the full pipeline after a local optimization. In the [Jimp follow-up](https://github.com/yaroslavlky/jimp-threadlyjs/blob/main/integrations/threadly/FOLLOWUP-RESULTS.md), median CPU time for 50,000 codec cycles fell from 1,009 ms to 709 ms. The ten-image batch still took about 3.3 s.

## Reproduce the runtime tests

The [benchmark suite](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks) ran at [c6eea0d](https://github.com/yaroslavlky/threadlyjs/commit/c6eea0d52add2d9a3261bd426290619fdddf3410) on a shared Linux x64 VM with nine logical CPUs, Node.js 24.24.0 and headless Chromium 158. Load varied. Repeat `node.mjs` and `browser-run.mjs` five times with separate output files for the runtime medians.

```sh
pnpm build
node benchmarks/node.mjs > node-results.json
node benchmarks/browser-run.mjs > chrome-results.json
node benchmarks/responsiveness.mjs > frame-results.json
node benchmarks/dispatch.mjs > dispatch-results.json
```
