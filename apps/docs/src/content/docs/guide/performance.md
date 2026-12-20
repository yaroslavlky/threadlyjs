---
title: 'Performance'
---

Measurements for [0699a03](https://github.com/yaroslavlky/threadlyjs/commit/0699a0321cd17b9e1c72c2794fb338cc6ce2b2c2) used a Linux x64 VM with an AMD EPYC 7763, nine available logical CPUs, Node.js 24.24.0 and headless Chromium 158.0.8127.0. Host load varied. The [run data](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/results/0699a03.json) includes the individual trials. Use the same hardware, input sizes and sample counts when comparing revisions.

Run the commands from the repository root. Repeat the Node and browser runtime commands five times with separate output files to reproduce the aggregation below.

```sh
pnpm build
node benchmarks/node.mjs > node-results.json
node benchmarks/browser-run.mjs > chrome-results.json
node benchmarks/responsiveness.mjs > frame-results.json
node benchmarks/dispatch.mjs > dispatch-results.json
```

## Node.js

### Serve a preview during a build

An editor requests a preview of `filter.js` while a documentation server highlights 644 Lodash modules. The build groups up to 16 files per chapter and returns 41 HTML pages in input order. A client on a separate thread sends one loopback HTTP request as each build starts. The server renders the preview on its main thread in all four modes.

| Build mode          | Idle HTTP | HTTP during build | Full build | Handwritten lines |
| ------------------- | --------: | ----------------: | ---------: | ----------------: |
| Main thread         |    2.3 ms |          320.6 ms |   317.8 ms |                 4 |
| Node worker_threads |    2.0 ms |            1.8 ms |   119.8 ms |                29 |
| Threadly            |    2.0 ms |            2.9 ms |   133.9 ms |                 8 |
| Piscina             |    2.2 ms |            2.3 ms |   141.6 ms |                11 |

All three pools started serving the preview before the build finished in 12 out of 12 rounds. The main thread alone did so in none. The HTTP timer runs from the client's fetch until it reads the whole body. The build timer includes submission, queueing, computation and collecting every page. These measurements describe one request at the start of a build. They do not predict latency under sustained traffic.

### Keep the renderer

The original asynchronous build function returns `files.map(processFile)`. The [Threadly adapter](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/workloads/build.threadly.mjs) imports the same worker-safe renderer. Callers still use `await build(files)`.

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

The inline callback needs the [Node compiler](../../integrations/node/). Close the pool when the service stops. These batches fit the queue limit. Use [bounded admission](../../api/parallel/) for larger inputs.

The line counts include nonblank lines in the handwritten adapters, including imports, pool shutdown and the native message handler. They exclude the common renderer, test harness, generated code and build setup. Counts depend on formatting and do not measure developer time. The native pool handles one batch at a time and has no recovery logic.

### Optimize a batch of SVGs

The same adapters send 271 flags from `flag-icons` through SVGO. Each job takes one SVG string and returns the optimized markup. Compare the full batch times when throughput matters more than servicing a concurrent request.

| Implementation      | Median batch time |
| ------------------- | ----------------: |
| Main thread         |        1,366.1 ms |
| Node worker_threads |          542.4 ms |
| Threadly            |          533.6 ms |
| Piscina             |          532.9 ms |

After three warm-ups and four measured rounds, Threadly took 510.8 ms to 551.4 ms. The three pools had overlapping ranges. Four rounds are too few to rank them reliably.

### Reproduce the measurements

```sh
pnpm build
node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs preview
THREADLY_BENCH_SAMPLES=4 node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs svg
```

The preview table shows medians from 12 rounds after three warm-ups. Each pool uses four workers. Mode order rotates each round. The machine was virtualized and timings varied. Repeat on your target hardware before interpreting small differences. See the [benchmark instructions](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks#application-workloads) for inputs and checks.

## Browser responsiveness

The [order filter](../../integrations/vite/#compare-the-worker-interfaces) scans one million generated IDs and aggregates matching orders by region. The query `777` must produce 3,700 matches in every mode. The production Vite build ran without cross-origin isolation. Each mode had one warm-up and 20 measured runs in rotating order.

| Execution         | Median time to result | Median longest frame gap | Largest frame gap |
| ----------------- | --------------------: | -----------------------: | ----------------: |
| Main thread       |               53.8 ms |                  54.6 ms |          154.2 ms |
| Native Web Worker |               48.9 ms |                  16.8 ms |           26.0 ms |
| Threadly          |               49.0 ms |                  17.0 ms |           28.0 ms |

Time to result covers invocation through response. The frame gap is the longest interval measured with `performance.now()` in `requestAnimationFrame` callbacks around the call, including the next frame after the result. It measures missed frame opportunities in this environment. Actual input latency also includes event delivery, rendering and device timing. The current example sends a string and a summary. Shipping a large dataset on every interaction can change the outcome.

## Worker startup and messaging

Each column shows medians across five runs, with 100 tasks per Node.js run and 50 per isolated Chromium run. Cold time measures worker creation through the first no-op reply. Warm time is the median of each run's p50 for sequential no-op calls to one worker. The two bulk tests use 40 tasks per run and two workers.

| Metric                  | Node native | Node Threadly | Chromium native | Chromium Threadly |
| ----------------------- | ----------: | ------------: | --------------: | ----------------: |
| Cold start (ms)         |        97.8 |          89.8 |            18.8 |              36.9 |
| Warm no-op (µs)         |          53 |            75 |              50 |               105 |
| 1 MiB clone (jobs/s)    |         494 |           531 |             281 |               274 |
| 1 MiB transfer (jobs/s) |         680 |           607 |             375 |               358 |

The worker changes every byte and returns a cloned result. Only the input moves in the transfer case. In the separate same-thread `structuredClone` test, cloning and transferring 1 MiB took 203 µs and 5 µs on Node.js, and 840 µs and 5 µs on Chromium (medians of per-run p50s).

Native workers receive the entire burst immediately. Threadly uses the scheduler and RPC with one active call per worker by default. In Chromium, the 1 MiB clone rates ranged from 108 to 352 jobs/s for native workers and 172 to 341 for Threadly. Small differences in medians can fall within the run-to-run variation.

## Dispatch and batching

The Node.js dispatch benchmark uses two warm workers and rotates the seven modes for seven rounds after one warm-up. The first two cases both limit submissions to two outstanding calls. The next three submit all 40 tasks together. The final two process the same 1,024 additions with different numbers of messages. Compare elapsed times within each workload.

| Workload        | Mode                          | Median (ms) | Min–max (ms) |
| --------------- | ----------------------------- | ----------: | -----------: |
| 40 × 1 MiB      | Native, two calls in flight   |        60.4 |    41.2–82.7 |
| 40 × 1 MiB      | Threadly, two calls in flight |        60.9 |    57.2–80.2 |
| 40 × 1 MiB      | Threadly, queued              |        67.6 |    54.0–78.0 |
| 40 × 1 MiB      | Threadly, `pipeline: true`    |        55.8 |   39.5–321.8 |
| 40 × 1 MiB      | Threadly, `transferResult`    |        58.2 |    44.0–67.3 |
| 1,024 additions | Threadly, individual calls    |        75.8 |    57.3–99.8 |
| 1,024 additions | Threadly, 16 batches of 64    |         8.3 |     7.9–12.3 |

## Pool size, queues and memory

Median jobs per second across five runs of the 60,000-iteration CPU task.

| Workers | Node native | Node Threadly | Chromium native | Chromium Threadly |
| ------- | ----------: | ------------: | --------------: | ----------------: |
| 1       |       5,786 |         3,834 |           5,562 |             3,887 |
| 2       |      10,106 |         7,031 |           7,974 |             2,203 |
| 4       |      15,023 |        10,006 |           6,124 |             9,091 |

On the main thread the same loop reached 6,074 jobs/s on Node.js and 5,896 on Chromium. Test several pool sizes with your workload. For short tasks, measure input latency or server response time as well as throughput. Reuse pools and limit queued snapshots to control memory usage.

Across five runs, the median peak Node.js process RSS was 343 MiB for the entire mixed suite. Chromium reported a median of 87 MiB of page heap in use at the end, excluding worker memory. These measurements cover different scopes. Use separate processes and identical queue limits to compare memory budgets.

[Benchmark source and additional workloads](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks)
