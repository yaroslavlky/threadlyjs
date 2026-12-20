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

Revision [0699a03](https://github.com/yaroslavlky/threadlyjs/commit/0699a0321cd17b9e1c72c2794fb338cc6ce2b2c2), Node.js 24.24.0 and headless Chromium 158.0.8127.0 on a Linux x64 VM with an AMD EPYC 7763 and nine logical CPUs available. The table shows median jobs per second across five runs of each runner with default settings. The transfer case moves only the input. Both modes clone the reply.

| Host and workload       | Jobs | Workers | Native | Threadly |
| ----------------------- | ---: | ------: | -----: | -------: |
| Node.js CPU             |  100 |       4 | 15,023 |   10,006 |
| Node.js 1 MiB clone     |   40 |       2 |    494 |      531 |
| Node.js 1 MiB transfer  |   40 |       2 |    680 |      607 |
| Chromium CPU            |   50 |       4 |  6,124 |    9,091 |
| Chromium 1 MiB clone    |   40 |       2 |    281 |      274 |
| Chromium 1 MiB transfer |   40 |       2 |    375 |      358 |

The native adapter posts the entire burst. Threadly uses the default one-call window. In Chromium, the 1 MiB clone runs ranged from 108 to 352 jobs/s for native workers and 172 to 341 for Threadly. Compare the [bounded runs](#dispatch-result-transfer-and-batching) for the same number of outstanding calls. See the [run data](results/0699a03.json) for the spread across trials.

## Shared record profile

`records.mjs` checks 500,000 increments per trial. After one warm-up, the medians of seven trials were 16.3 ms for raw atomic increments plus version bumps, 71.7 ms with a notification on every increment, 28.5 ms for an unobserved shared record and 58.5 ms with a subscriber. The flag stays set after unsubscribe so a worker exiting during cleanup cannot suppress another worker's notifications.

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

| Workload        | Mode                          | Median (ms) | Min–max (ms) |
| --------------- | ----------------------------- | ----------: | -----------: |
| 40 × 1 MiB      | Native, two calls in flight   |        60.4 |    41.2–82.7 |
| 40 × 1 MiB      | Threadly, two calls in flight |        60.9 |    57.2–80.2 |
| 40 × 1 MiB      | Threadly, queued              |        67.6 |    54.0–78.0 |
| 40 × 1 MiB      | Threadly, `pipeline: true`    |        55.8 |   39.5–321.8 |
| 40 × 1 MiB      | Threadly, `transferResult`    |        58.2 |    44.0–67.3 |
| 1,024 additions | Threadly, individual calls    |        75.8 |    57.3–99.8 |
| 1,024 additions | Threadly, 16 batches of 64    |         8.3 |     7.9–12.3 |

## Mixed load and recovery

After `pnpm build`, run `node benchmarks/stress.mjs` and `node benchmarks/stress.mjs --pipeline` separately. Set `THREADLY_STRESS_JOBS=4096` for a smoke run. The default is one million checked calls, in waves of 64 against four workers. One in 32 calls computes 100,000 iterations. The others echo their index. Four extra places allow retiring slots to count against capacity.

Every 16,384 calls and at the end, the runner cancels 64 submissions, checks progress, then crashes a worker alongside 32 independent calls. It checks every result and confirms the pool drains. The crash has a deadline so it cannot take another request with it through pipelining.

The JSON reports submission-to-result p95 and p99 for the measured calls, including queue time. Elapsed time and peak process RSS include interruptions and shutdown. Memory samples contain process RSS and main-isolate heap and ArrayBuffer bytes. Repeat on the same host and inspect trends across samples. One run cannot establish a leak or predict service latency.
