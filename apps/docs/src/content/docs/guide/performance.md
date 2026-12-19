---
title: 'Performance'
---

Run from the repository root with Node.js 24 and Chrome installed. The scripts emit JSON with raw timings and correctness checks. Keep the payloads and sample counts fixed when comparing revisions.

```sh
pnpm build
node benchmarks/node.mjs > node-results.json
node benchmarks/browser-run.mjs > chrome-results.json
node benchmarks/responsiveness.mjs > frame-results.json
```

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
