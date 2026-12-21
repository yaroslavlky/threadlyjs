# Task codec microbenchmark

Build a baseline checkout and a candidate checkout with the same toolchain.
From the candidate checkout run:

```sh
node benchmarks/codec/compare.mjs /path/to/baseline results-codec.json
```

This repeatedly packs and decodes a Jimp-shaped plain argument and encodes
and decodes a typed-array reply. Both internal codec modules are bundled with
the same esbuild settings. Eight alternating rounds report wall and current
thread CPU time; each round verifies the result. It deliberately excludes
JPEG computation, structured cloning, worker startup and RPC. No general
end-to-end speedup should be inferred from this microbenchmark.

The codec's ordinary data path avoids allocating shared-memory caches which
are only needed when the message contains handles, and avoids duplicate
envelope/descriptor inspection. Shared records, mutexes and fixed/JSON
descriptors retain their validation and aliasing behavior. The scheduler
handshake timeout is separately configurable for large worker modules; it
does not make initialization faster.
