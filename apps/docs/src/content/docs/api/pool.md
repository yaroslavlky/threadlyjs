---
title: pool()
description: Set queue limits, pass an AbortSignal and move an ArrayBuffer into a worker.
---

A pool owns its workers and queue. This example uses the [registered sum worker](../../getting-started/registered-workers/) from `worker.mjs`. Save the caller as `pool.mts` and run `node pool.mts` on Node.js 24.

```ts
import { entry, pool } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const sum = entry<(values: Uint8Array) => number>(source, 'sum@1')
const workers = pool({ size: 2, maxQueue: 8 })
const bytes = new Uint8Array([3, 5])

try {
  const result = await workers.run(sum, [bytes], {
    timeoutMs: 2000,
    transfer: [bytes.buffer],
  })
  console.log(result, bytes.byteLength) // 8 0
} finally {
  await workers.close()
}
```

## Pool options

| Option     | Default                                    | Effect                                                                  |
| ---------- | ------------------------------------------ | ----------------------------------------------------------------------- |
| `size`     | Host parallelism minus one, clamped to 1–4 | Maximum workers. Set an integer from 1 to 1,024.                        |
| `maxQueue` | `2 * size`                                 | Extra places for waiting jobs. Use 0 to reject excess work immediately. |
| `idleMs`   | 1,000 ms                                   | Time an idle worker can stay alive for reuse.                           |

## Run options

`workers.run(entry, args, options)` accepts a registered entry. The callable returned by `thread()` already uses the default pool.

- `timeoutMs` sets a deadline from submission, including the snapshot and queue time. By default there is no deadline.
- `signal` accepts an `AbortSignal`. A running task can read [taskSignal()](../../architecture/runtime/) to cooperate with cancellation.
- `transfer` lists distinct `ArrayBuffer` objects reachable from the arguments. The example moves the entire backing buffer at submission. The original view becomes empty even if the job is later cancelled.

## Closing the pool

`close()` stops admission and drains accepted work for up to 5,000 ms. Pass a different timeout in milliseconds to `close(timeoutMs)`. Jobs remaining at the deadline are cancelled. Use `shutdown()` separately for the default pool.
