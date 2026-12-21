---
title: 'Performance'
---

Refreshed Node.js measurements for [c6eea0d](https://github.com/yaroslavlky/threadlyjs/commit/c6eea0d52add2d9a3261bd426290619fdddf3410) used a Linux x64 shared VM with an AMD EPYC 9V74, nine visible logical CPUs and Node.js 24.24.0. Headless Chromium 158.0.8127.0 was rerun on this host. [Refreshed run data](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/results/c6eea0d.json) · [Historical run data](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/results/0699a03.json). Host load varied substantially; comparing these figures with the older machine is not a controlled revision comparison.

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
| Main thread         |   18.4 ms |        2,124.5 ms | 2,066.5 ms |                 4 |
| Node worker_threads |    8.1 ms |           28.6 ms |   954.0 ms |                29 |
| Threadly            |   12.1 ms |           37.4 ms |   915.6 ms |                 8 |
| Piscina             |   17.9 ms |           25.7 ms |   893.1 ms |                11 |

Rounds in which request handling began before the build finished (out of 12): Main thread: 0, Node worker_threads: 12, Threadly: 12, Piscina: 12. The HTTP timer runs from the client's fetch until it reads the whole body. The build timer includes submission, queueing, computation and collecting every page. These measurements describe one request at the start of a build. They do not predict latency under sustained traffic.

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
| Main thread         |        6,910.3 ms |
| Node worker_threads |        6,974.7 ms |
| Threadly            |        6,400.3 ms |
| Piscina             |        4,649.1 ms |

After three warm-ups and four measured rounds, Threadly took 4,749.1 ms to 7,626.7 ms. Four rounds are too few to rank the pools reliably.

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
| Main thread       |              136.0 ms |                 139.6 ms |          667.8 ms |
| Native Web Worker |              133.1 ms |                  24.3 ms |          144.1 ms |
| Threadly          |              159.0 ms |                  24.1 ms |           98.5 ms |

Time to result covers invocation through response. The frame gap is the longest interval measured with `performance.now()` in `requestAnimationFrame` callbacks around the call, including the next frame after the result. It measures missed frame opportunities in this environment. Actual input latency also includes event delivery, rendering and device timing. The current example sends a string and a summary. Shipping a large dataset on every interaction can change the outcome.

## Worker startup and messaging

Each column shows medians across five runs, with 100 tasks per Node.js run and 50 per isolated Chromium run. Cold time measures worker creation through the first no-op reply. Warm time is the median of each run's p50 for sequential no-op calls to one worker. The two bulk tests use 40 tasks per run and two workers.

| Metric                  | Node native | Node Threadly | Chromium native | Chromium Threadly |
| ----------------------- | ----------: | ------------: | --------------: | ----------------: |
| Cold start (ms)         |     1,196.4 |         843.1 |            82.3 |             387.8 |
| Warm no-op (µs)         |         123 |           194 |             170 |               110 |
| 1 MiB clone (jobs/s)    |          44 |            50 |              43 |                82 |
| 1 MiB transfer (jobs/s) |          31 |            24 |              23 |                49 |

The worker changes every byte and returns a cloned result. Only the input moves in the transfer case. In the separate same-thread `structuredClone` test, cloning and transferring 1 MiB took 327 µs and 9 µs on Node.js, and 2,240 µs and 5 µs on Chromium (medians of per-run p50s).

Native workers receive the entire burst immediately. Threadly uses the scheduler and RPC with one active call per worker by default. See the raw data for the range across runs. Small differences in medians can fall within the run-to-run variation.

## Dispatch and batching

The Node.js dispatch benchmark uses two warm workers and rotates the seven modes for seven rounds after one warm-up. The first two cases both limit submissions to two outstanding calls. The next three submit all 40 tasks together. The final two process the same 1,024 additions with different numbers of messages. Compare elapsed times within each workload.

| Workload        | Mode                          | Median (ms) |  Min–max (ms) |
| --------------- | ----------------------------- | ----------: | ------------: |
| 40 × 1 MiB      | Native, two calls in flight   |       774.7 | 162.5–1,490.6 |
| 40 × 1 MiB      | Threadly, two calls in flight |       581.3 | 230.7–1,810.2 |
| 40 × 1 MiB      | Threadly, queued              |     1,151.5 | 242.2–1,418.3 |
| 40 × 1 MiB      | Threadly, `pipeline: true`    |       531.9 | 172.2–1,213.9 |
| 40 × 1 MiB      | Threadly, `transferResult`    |       582.4 | 241.9–1,008.6 |
| 1,024 additions | Threadly, individual calls    |     2,144.3 | 379.9–3,428.3 |
| 1,024 additions | Threadly, 16 batches of 64    |        53.9 |    16.0–294.9 |

## Pool size, queues and memory

Median jobs per second across five runs of the 60,000-iteration CPU task.

| Workers | Node native | Node Threadly | Chromium native | Chromium Threadly |
| ------- | ----------: | ------------: | --------------: | ----------------: |
| 1       |       2,127 |           222 |           2,004 |             1,878 |
| 2       |       1,089 |           456 |           1,060 |             1,082 |
| 4       |       1,091 |           149 |             659 |               892 |

On the main thread the same loop reached 2,407 jobs/s on Node.js and 1,777 on Chromium. Test several pool sizes with your workload. For short tasks, measure input latency or server response time as well as throughput. Reuse pools and limit queued snapshots to control memory usage.

Across five runs, the median peak Node.js process RSS was 360 MiB for the entire mixed suite. Chromium reported a median of 93 MiB of page heap in use at the end, excluding worker memory. These measurements cover different scopes. Use separate processes and identical queue limits to compare memory budgets.

[Benchmark source and additional workloads](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks)

## Codec optimization and Jimp

The [Jimp follow-up](https://github.com/yaroslavlky/jimp-threadlyjs/blob/main/integrations/threadly/FOLLOWUP-RESULTS.md) reports 50,000 codec cycles dropping from 1,008.9 to 709.1 ms in median CPU time (eight alternating rounds). The median ten-image batch did not improve: 3,254.7 → 3,321.2 ms. This separate paired comparison against `a6e61dd` is not a comparison of the runtime tables on different machines.
