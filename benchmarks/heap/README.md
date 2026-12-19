# Shared heap prototype

This Node.js research fixture uses one fixed SharedArrayBuffer, one published root, and one cooperative lock. Handles identify the heap, block slot and generation. Applications get copied snapshots. See the [lifetime and recovery decision](./ADR.md).

## Run

```sh
node --experimental-strip-types benchmarks/heap/bench.ts
pnpm exec tsc -p benchmarks/heap/tsconfig.json
pnpm exec vitest run tests/benchmarks/heap.test.ts
```

## Results

The deterministic 4 KiB trace allocates four 1,000-byte blocks, releases the first two, then requests 1,800 bytes.

| Allocator            | Request       | Live bytes | Available bytes | Largest free extent |
| -------------------- | ------------- | ---------: | --------------: | ------------------: |
| Bump arena           | Out of memory |      2,000 |              96 |                  96 |
| Coalescing first-fit | Allocated     |      3,800 |             296 |                 200 |

The arena strands 2,000 bytes until teardown. The free list reuses the released area and has 96 free bytes outside its largest extent at the end of the trace.

On Node.js v24.18.1, four workers ran 1,000 decisions each with starting seed `0x746872` and a 32 KiB free-list heap. A local run completed 2,009 allocations and recovered one 32,768-byte extent. The lock recorded 8,819 failed attempts to acquire an occupied lock. The 126.891 ms elapsed time includes worker startup. The count varies with scheduling and lock notifications, and the run gives a single workload sample.

The tests compare 400 seeded operations per allocator with a byte occupancy model and check live payloads after each operation. Worker tests force lock contention, retain 1,000 updates during resize, read a growing player list, observe a queued reference become stale after slot reuse, and wake a waiter after confirmed lock-owner death. The lifetime model reports which roots each reclamation strategy retains.

## Decision

Defer the shared heap for the MVP and the players example. The fixture serializes all access, retires exhausted generations, and requires coordinated poisoning when the owner dies. The single published root has no queue lease or graph collector. The current evidence supports this bounded Node.js experiment. A later proposal needs a scheduler-owned root and quiescence protocol, workload-specific contention and fragmentation measurements, and cross-runtime tests.
