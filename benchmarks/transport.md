# Experimental binary RPC frames

The scheduler RPC defaults to native structured clone and transfer. To try the
experimental route with a trusted worker, construct a direct
`Connection(port, onFailure, undefined, { sharedFrames: true })`. The peer's
ordinary version-1 ready message must advertise the same frame ABI. A round-trip
probe confirms that both endpoints can write shared memory; native calls can
proceed in the meantime. An older worker never receives a frame setup message.

Requests and replies choose their routes independently. With no explicit
transfer list, a fixed, whole `ArrayBuffer` or `Uint8Array` from 16 KiB through
1 MiB can use a slot. Smaller values, subarrays, resizable buffers, Node Buffer
instances, unrecognized formats and pool exhaustion use native messaging.
Each direction lazily registers its own two-slot pool (about 2 MiB per direction).
The reader copies into private storage before atomically returning credit. A
crash or failed publication discards the connection's pools rather than reusing
their storage or replaying the call. Cancellation and errors always travel on
the control channel. This is not a zero-copy transport.

Protocols layered over RPC can supply an experimental `frameAdapter` in the
connection options for requests or in the third `serve` argument for replies.
The adapter can select one binary leaf of its own trusted envelope and provide
an otherwise equivalent clone template with a null placeholder and a short
own-property path. Aliased binary leaves, application-defined getters and
unrecognized envelopes should stay on the native route. The receiving RPC
endpoint reconstructs the template before returning credit. No adapter is
needed on the receiving side. This benchmark does not enable frames in Core,
pooled tasks or actors.

## Reproduce

```sh
pnpm build
node benchmarks/transport.mjs 200 15 5 64,16384,262144,1048576 > transport.json
```

Arguments are iterations per round, measured rounds, warmup rounds and a
comma-separated list of sizes in bytes. Use multiple independent processes
and at least 10,000 calls per measured round to qualify p99. The runner compares
raw clone, raw owned transfer, raw private-copy transfer, native RPC clone,
native RPC private-copy transfer and opt-in RPC SAB frames. All six run against
real Node workers at a one-call window in request-only, reply-only and
bidirectional cases. The owned-transfer route starts with a disposable buffer;
its preparation is outside call latency but inside throughput and CPU
measurement. Do not compare it as an ownership-preserving replacement.

The JSON records route selections, per-round p50/p95/p99, throughput, process
CPU and end-of-round RSS (not peak RSS). Startup and warmups are excluded.
The runner checks byte results, the native fallbacks for small inputs and actual
frame selection in each eligible direction. This is a local transport comparison,
not an enablement profile: it does not prove a release threshold, runtime
portability, performance with competing workers, or coverage of Core workloads.

## Local decision, 2026-12-24

On Linux x64 and Node 24.18.1, the command above gave these median per-round RPC measurements for a 1 MiB round trip. Timings are in milliseconds. One run cannot establish a portable threshold.

| Path          |   p50 |   p95 |   p99 | Calls/s |
| ------------- | ----: | ----: | ----: | ------: |
| Clone         | 0.233 | 0.690 | 1.452 |    3071 |
| Shared frames | 0.335 | 0.944 | 2.033 |    2318 |

Keep the default disabled. To evaluate the same route through core, pass `sharedFrames: true` to `pool()`. A single binary argument without captures or a binary result can qualify. General objects keep their native clone semantics. Explicit graph handles use their own shared arena regardless of the frame option.
