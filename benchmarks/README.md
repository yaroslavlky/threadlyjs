# Benchmarks

Run from the root after `pnpm build`. Redirect JSON to a file to keep raw timings and host metadata.

```sh
node benchmarks/node.mjs
node benchmarks/browser-run.mjs
node benchmarks/records.mjs
```

The Node and Chrome runners use the same tasks, payload checks and timer boundaries. Node runs 100 jobs by default (override with `THREADLY_BENCH_SAMPLES`). Chrome runs 50 on a cross-origin isolated page. Bulk batches are capped at 40 jobs. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a specific Chromium executable.

The suite compares same-thread execution, native workers and Threadly RPC through a pool of one, two or four workers. It measures startup, shutdown, throughput and end-to-end latency including queuing, plus process or browser memory where available. Raw workers receive all messages immediately. Threadly schedules one active request per worker. Buffer cases check copies, transfer detachment and byte integrity. Shared counters must reach the exact expected totals.

## Single local sample

Node.js 24.18.1 and Chrome 158.0.8127.88 on Linux x86_64, Ryzen AI 9 HX 370, 24 logical processors. Values are jobs per second, rounded to the nearest integer.

| Host and workload     | Jobs | Workers | Native | Threadly |
| --------------------- | ---: | ------: | -----: | -------: |
| Node CPU              |  100 |       4 | 15,861 |   13,054 |
| Node 1 MiB transfer   |   40 |       2 |    977 |      998 |
| Chrome CPU            |   50 |       4 | 11,574 |   10,858 |
| Chrome 1 MiB transfer |   40 |       2 |    628 |      585 |

## Shared record profile

`records.mjs` checks 500,000 increments per trial. On Node 24, after one warm-up, the median of seven trials for raw atomic increments plus version bumps was 16.4 ms. Always notifying waiters raised it to 37.2 ms. Skipping notification until the first subscription reduced the unobserved record median from 43.6 to 28.1 ms. The observed case changed from 45.8 to 47.9 ms. The flag stays set after unsubscribe so a worker exiting during cleanup cannot suppress another worker's notifications.

These local timings are sensitive to CPU load and worker startup. Repeat on dedicated hardware, compare distributions, and keep correctness checks enabled before setting regression thresholds. For allocator experiments see the [shared heap decision](heap/ADR.md).

## Browser responsiveness

Run `node benchmarks/responsiveness.mjs` after building the workspaces. It builds the order filter in `examples/responsiveness`, serves it on loopback and drives all three modes in Chrome. It checks the match count, rotates the order of the modes, discards one warm-up per mode and prints 20 raw frame-gap and result timings per mode by default. Override with `THREADLY_BENCH_SAMPLES`. This runner also accepts `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

The [performance guide](../apps/docs/src/content/docs/guide/performance.md) reports a local run and describes the timer boundaries. The runtime suite's `round-trip` case uses sequential no-op calls to one warm worker. Its `noop` batches still measure latency under contention.
