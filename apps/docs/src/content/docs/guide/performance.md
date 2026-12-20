---
title: 'Performance'
---

Run from the repository root with Node.js 24. Only the browser benchmarks require Chrome. The scripts emit JSON with raw timings and correctness checks. Keep the payloads and sample counts fixed when comparing revisions.

```sh
pnpm build
node benchmarks/node.mjs > node-results.json
node benchmarks/browser-run.mjs > chrome-results.json
node benchmarks/responsiveness.mjs > frame-results.json
```

## Node.js

### Serve a preview during a build

An editor requests a preview of `filter.js` while a documentation server highlights 644 Lodash modules. The build groups up to 16 files per chapter and returns 41 HTML pages in input order. A client on a separate thread sends one loopback HTTP request as each build starts. The server renders the preview on its main thread in all four modes.

| Build mode          | Idle HTTP | HTTP during build | Full build | Handwritten lines |
| ------------------- | --------: | ----------------: | ---------: | ----------------: |
| Main thread         |    5.6 ms |          761.2 ms |   745.6 ms |                 4 |
| Node worker_threads |    5.2 ms |           17.7 ms |   619.7 ms |                29 |
| Threadly            |    5.7 ms |           12.6 ms |   561.8 ms |                 8 |
| Piscina             |    8.5 ms |           12.9 ms |   501.9 ms |                11 |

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
| Main thread         |            6.12 s |
| Node worker_threads |            4.37 s |
| Threadly            |            4.97 s |
| Piscina             |            5.28 s |

This sample used the same machine, three warm-ups and four measured rounds. Threadly times ranged from 2.80 to 8.21 seconds. The spread is too large to rank the pools reliably.

### Reproduce the measurements

```sh
pnpm build
node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs preview
THREADLY_BENCH_SAMPLES=4 node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs svg
```

The preview table shows medians from 12 rounds after three warm-ups on Node.js 24.24.0, Linux x64, AMD EPYC 9V74, nine available logical CPUs. Each pool uses four workers. Mode order rotates each round. The machine was virtualized and timings varied. Repeat on your target hardware before interpreting small differences. See the [benchmark instructions](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks#application-workloads) for inputs and checks.

## Browser responsiveness

The [order filter](../../integrations/vite/#compare-the-worker-interfaces) scans one million generated IDs and aggregates matching orders by region. The query `777` must produce 3,700 matches in every mode. A production Vite build runs on Headless Chrome 158.0.8127.88, Node.js 24.18.1, Linux x64 6.17.0-41, Ryzen AI 9 HX 370 with 24 logical CPUs. One warm-up and 20 recorded runs per mode, rotating mode order, with browser isolation disabled.

| Execution         | Median time to result | Median longest frame gap | Largest frame gap |
| ----------------- | --------------------: | -----------------------: | ----------------: |
| Main thread       |               24.1 ms |                  24.7 ms |           32.9 ms |
| Native Web Worker |               21.8 ms |                  16.7 ms |           17.1 ms |
| Threadly          |               22.4 ms |                  16.7 ms |           16.9 ms |

Time to result covers invocation through response. The frame gap is the longest interval measured with `performance.now()` in `requestAnimationFrame` callbacks around the call, including the next frame after the result. It measures missed frame opportunities in this environment. Actual input latency also includes event delivery, rendering and device timing. The current example sends a string and a summary. Shipping a large dataset on every interaction can change the outcome.

## Worker startup and messaging

Same host and versions, 100 jobs on Node and 50 in cross-origin isolated Chrome. Cold time is one fresh worker through its first no-op reply; shutdown is measured separately in JSON. Warm time is the median of sequential no-op round trips on one worker.

| Metric                            |  Node native | Node Threadly | Chrome native | Chrome Threadly |
| --------------------------------- | -----------: | ------------: | ------------: | --------------: |
| Cold to first reply               |      31.7 ms |       30.7 ms |       18.7 ms |         16.5 ms |
| Warm no-op round trip             |        18 µs |         19 µs |         20 µs |           15 µs |
| 1 MiB clone batch, two workers    | 1,175 jobs/s |    871 jobs/s |  1,370 jobs/s |      539 jobs/s |
| 1 MiB transfer batch, two workers | 1,417 jobs/s |  1,691 jobs/s |  1,034 jobs/s |      883 jobs/s |

The bulk batch has 40 jobs. Each worker changes every byte and returns a cloned result. Transfer only applies to the input. The separate same-thread `structuredClone` test has a 1 MiB median of 344 µs for clone and 4 µs for transfer on Node. Chrome measured 445 µs for clone and transfer at its timer's resolution for the median. A transfer can reduce bytes copied and still lose throughput in an individual batch.

The native path posts all messages immediately. The Threadly path exercises `Scheduler` and RPC with one active call per worker, without the compiler or React. Batch latencies include queueing. These are local observations from one run, with no ranking implied by small timing differences.

## Pool size, queues and memory

CPU throughput in jobs per second for the benchmark's 60,000-iteration loop:

| Workers | Node native | Node Threadly | Chrome native | Chrome Threadly |
| ------- | ----------: | ------------: | ------------: | --------------: |
| 1       |       7,304 |         6,293 |         9,363 |           8,354 |
| 2       |      13,250 |        15,529 |        14,104 |          10,881 |
| 4       |      22,845 |        22,816 |        17,953 |          17,212 |

Run the same CPU job on the main thread as a baseline. This run completed about 8,800 jobs/s there on either host. For short or infrequent calls, start with local execution and move the work when it measurably interrupts input or server requests. Reuse pools for repeated jobs. Check p95 under the app's workload and keep the queue short enough to bound both waiting time and the number of retained snapshots.

The Node run reached 392 MiB peak process RSS for the entire mixed workload, including worker runtimes, queued buffers and a closing heap subject to GC. Chrome reported about 85 MiB of used page heap at the end. That figure is page-level and excludes worker memory. For a memory budget, measure an idle baseline and peak RSS under the same payload and queue limits in separate processes per configuration.

[Benchmark source and additional workloads](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks)
