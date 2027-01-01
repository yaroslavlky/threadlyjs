# Benchmarks

Run from the root after `pnpm build`. Redirect JSON to a file to keep raw timings and host metadata.

```sh
node benchmarks/node.mjs
node benchmarks/browser-run.mjs
node benchmarks/records.mjs
```

The Node and Chrome runners use the same tasks, payload checks and timer boundaries. Node runs 100 jobs by default (override with `THREADLY_BENCH_SAMPLES`). Chrome runs 50 on a cross-origin isolated page. Bulk batches are capped at 40 jobs. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a specific Chromium executable.

The suite compares same-thread execution, native workers and Threadly RPC through a pool of one, two or four workers. It measures startup, shutdown, throughput and end-to-end latency including queuing, plus process or browser memory where available. Raw workers receive all messages immediately. Threadly uses one active request per worker by default. Buffer cases check copies, transfer detachment and byte integrity. Shared counters must reach the exact expected totals.

## Runtime measurements

Refreshed Node.js measurements for [c6eea0d](https://github.com/yaroslavlky/threadlyjs/commit/c6eea0d52add2d9a3261bd426290619fdddf3410): Node.js 24.24.0 on a Linux x64 shared VM with an AMD EPYC 9V74 and nine visible logical CPUs. Headless Chromium 158.0.8127.0 was also rerun on this host. The table shows median jobs per second across five runs of each runner with default settings. The transfer case moves only the input. Both modes clone the reply. Host load varied substantially; revisions and machines are not a controlled comparison.

| Host and workload       | Jobs | Workers | Native | Threadly |
| ----------------------- | ---: | ------: | -----: | -------: |
| Node.js CPU             |  100 |       4 |  1,091 |      149 |
| Node.js 1 MiB clone     |   40 |       2 |     44 |       50 |
| Node.js 1 MiB transfer  |   40 |       2 |     31 |       24 |
| Chromium CPU            |   50 |       4 |    659 |      892 |
| Chromium 1 MiB clone    |   40 |       2 |     43 |       82 |
| Chromium 1 MiB transfer |   40 |       2 |     23 |       49 |

The native adapter posts the entire burst. Threadly uses the default one-call window. Compare the [bounded runs](#dispatch-result-transfer-and-batching) for the same number of outstanding calls. See the [refreshed run data](results/c6eea0d.json) and [historical run data](results/0699a03.json) for the spread across trials.

## Shared record profile

Run `node benchmarks/records.mjs` to compare raw Atomics, fixed Int32 fields and graph numbers, with and without a watcher. The old 0.3 shared record and its observer bit have been removed.

These local timings are sensitive to CPU load and worker startup. Repeat on dedicated hardware, compare distributions, and keep correctness checks enabled before setting regression thresholds. For allocator experiments see the [shared heap decision](heap/ADR.md).

## Browser responsiveness

Run `node benchmarks/responsiveness.mjs` after building the workspaces. It builds the order filter in `examples/responsiveness`, serves it on loopback and drives all three modes in Chrome. It checks the match count, rotates the order of the modes, discards one warm-up per mode and prints 20 raw frame-gap and result timings per mode by default. Override with `THREADLY_BENCH_SAMPLES`. This runner also accepts `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

The [performance guide](../apps/docs/src/content/docs/guide/performance.md) reports a local run and describes the timer boundaries. The runtime suite's `round-trip` case uses sequential no-op calls to one warm worker. Its `noop` batches still measure latency under contention.

## Application workloads

Run from the repository root after `pnpm install --frozen-lockfile` and `pnpm build`. The two commands use the same [main thread](workloads/main.mjs), [worker_threads](workloads/native.mjs), [Threadly](workloads/build.threadly.mjs) and [Piscina](workloads/piscina.mjs) adapters.

```sh
node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs preview > preview.json
node --import @threadlyjs/compiler/register benchmarks/workloads/run.mjs svg > svg.json
```

- **preview** groups the sorted JavaScript files in lodash-es into chapters of up to 16 modules. Each job renders a complete HTML page with highlight.js. A separate client worker fetches a preview of filter.js from a loopback HTTP server once at idle and once at the start of each build. The server always renders the preview on its main thread. The client measures through body consumption. `duringBuild` counts handlers that started while the batch was active. Client scheduling and loopback transport affect these measurements.
- **svg** optimizes the complete 4×3 collection in flag-icons with SVGO defaults. Each job receives a source string and returns the full optimized SVG. The timer covers the whole batch, including scheduling, copying and collecting ordered results.

Each mode runs alone with the same in-memory inputs. The pools stay open and use four workers each. The native adapter assigns the next item to a free worker. The initial main-thread output is the reference for every warm-up and timed batch. The runner also compares every HTTP response with the expected HTML. Input loading and output checks are outside the batch timer.

Both commands discard three warm-ups, rotate the starting mode and print host details, medians and raw measurements for 12 rounds by default. Set `THREADLY_BENCH_SAMPLES` to change the measured count. Use a multiple of four to balance starting positions. Append `--smoke` for one correctness pass over eight inputs without warm-up. Never use smoke timings for comparisons.

The summary counts nonblank adapter lines, including imports, the native worker entry and shutdown. Common file processing, the caller, compiler configuration and generated code are excluded. Compare the actual files alongside the counts. See the [performance guide](../apps/docs/src/content/docs/guide/performance.md#nodejs) for an example run.

## Dispatch, result transfer and batching

After building, run `node benchmarks/dispatch.mjs` on Node.js 24. The script rotates seven cases across seven rounds after one warm-up and prints the raw elapsed times and medians. Two warm workers process 40 inputs of 1 MiB. Compare native and Threadly with one outstanding call per lane, then compare queued calls, one-call lookahead and transferring only the result. Input ownership stays with the caller. The two short-task cases compare 1,024 individual additions with 16 messages of 64 additions. Checks run outside the timer. Compare within each workload on an idle host.

| Workload        | Mode                          | Median (ms) |  Min–max (ms) |
| --------------- | ----------------------------- | ----------: | ------------: |
| 40 × 1 MiB      | Native, two calls in flight   |       774.7 | 162.5–1,490.6 |
| 40 × 1 MiB      | Threadly, two calls in flight |       581.3 | 230.7–1,810.2 |
| 40 × 1 MiB      | Threadly, queued              |     1,151.5 | 242.2–1,418.3 |
| 40 × 1 MiB      | Threadly, `pipeline: true`    |       531.9 | 172.2–1,213.9 |
| 40 × 1 MiB      | Threadly, `transferResult`    |       582.4 | 241.9–1,008.6 |
| 1,024 additions | Threadly, individual calls    |     2,144.3 | 379.9–3,428.3 |
| 1,024 additions | Threadly, 16 batches of 64    |        53.9 |    16.0–294.9 |

## Mixed load and recovery

After `pnpm build`, run `node benchmarks/stress.mjs` and `node benchmarks/stress.mjs --pipeline` separately. Set `THREADLY_STRESS_JOBS=4096` for a smoke run. The default is one million checked calls, in waves of 64 against four workers. One in 32 calls computes 100,000 iterations. The others echo their index. Four extra places allow retiring slots to count against capacity.

Every 16,384 calls and at the end, the runner cancels 64 submissions, checks progress, then crashes a worker alongside 32 independent calls. It checks every result and confirms the pool drains. The crash has a deadline so it cannot take another request with it through pipelining.

The JSON reports submission-to-result p50, p95 and p99 across workload calls, including queue time and cold startup. `p99SampleSufficient` flags runs with at least 10,000 calls; a smoke run checks correctness, not tail latency. `jobsPerSecond` divides the workload count by the full elapsed time, including interruptions and shutdown. `workloadJobsPerSecond` divides that same count by the time spent in the measured waves only. Neither rate counts the cancellation or recovery calls as workload completions. Peak process RSS covers the whole run; memory samples contain process RSS and main-isolate heap and ArrayBuffer bytes. Repeat on the same host and inspect trends across samples. One run cannot establish a leak or predict service latency.

## Codec optimization and Jimp integration

The [Jimp follow-up](https://github.com/yaroslavlky/jimp-threadlyjs/blob/main/integrations/threadly/FOLLOWUP-RESULTS.md) reports paired results and reproduction commands. For 50,000 codec cycles, median current-thread CPU time fell from 1,008.9 to 709.1 ms across eight alternating rounds. The warmed ten-image Jimp batch did not speed up (3,254.7 vs 3,321.2 ms). These separate measurements used the optimization candidate against `a6e61dd`; they are not derived from the historical runtime table.

## Shared graph and binary transport

Run `node benchmarks/graph-stress.mjs 100 10000` after building. Each seed runs a sequence of edits on a cyclic graph and native JS data, comparing a fresh snapshot after every operation. This is a correctness workload. It includes collection and checks for shared backing stores and reference identity. The real worker contention and failure cases live in `tests/core/graph.test.ts` and `tests/memory/arena.test.ts`.

Use the [transport comparison](transport.md) to compare native messaging, transfers and experimental reusable binary frames. Frame publication still copies data on both ends.
