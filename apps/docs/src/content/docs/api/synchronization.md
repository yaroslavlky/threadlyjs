---
title: 'watch(), mutex(), channel(), barrier()'
---

A sale changes `available` and `sold` together. Use the same `mutex()` for every reader and writer that needs a consistent pair. Use `watch()` to find out when to read again.

```ts
import { fixed, mutex, watch } from '@threadlyjs/core'

const stock = fixed({ available: 'i32', sold: 'i32' })
stock.available = 2
const guard = mutex()
const unsubscribe = watch(stock, (version) => console.log(version))
try {
  const release = await guard.lock()
  try {
    stock.available -= 1
    stock.sold += 1
  } finally {
    release()
  }
} finally {
  unsubscribe()
}
```

## watch()

Observe a [shared graph](shared.md), [fixed view](fixed.md) or [JSON document](shared-json.md). The callback receives a version, which may wrap, and several writes can cause one callback. To read several fields consistently, take a graph or JSON snapshot, or lock the fixed view with the same mutex used by writers. Call the returned function to unsubscribe. Passing a value without a supported shared brand throws `TypeError`.

## mutex()

Await `lock()` and always call the release function in `finally`. Waiters can acquire the shared lock in any order. Cancelling a waiter rejects with the abort reason and leaves the current owner in place.

- Omit `owner` for a fresh token each time. If you acquire twice without releasing, the second call waits. Reuse an explicit token to detect recursion.
- If you confirm that the owner died, call `poison(owner)`. It returns `false` if that token no longer holds the lock. Otherwise it permanently disables the lock. Later attempts to acquire or release it fail with `MutexPoisonedError`.

## channel()

```ts
import { channel } from '@threadlyjs/core'

const queue = channel<number>(1)
await queue.send(42)
queue.close()
console.log(await queue.receive()) // { done: false, value: 42 }
```

**Experimental.** FIFO within a single JavaScript isolate. Capacity is a nonnegative safe integer. Zero pairs sender and receiver directly. A full buffer makes `send()` wait. Closing rejects pending and future sends and lets receivers drain remaining values before returning `{ done: true, value: undefined }`. Abort rejects the individual wait. Invalid capacity throws `RangeError`.

## barrier()

```ts
import { barrier } from '@threadlyjs/core'

const gate = barrier(2)
await Promise.all([gate.wait(), gate.wait()])
gate.close()
```

**Experimental.** Release a generation once `parties` arrivals are waiting in the same isolate. `parties` must be a positive safe integer or construction throws `RangeError`. Aborting a pending arrival rejects that generation. The next arrival starts a new one. Closing rejects pending and future arrivals. Channel and barrier handles stay on the creating isolate.

## API details

| API                     | Contract                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `watch(state, changed)` | Version notifications. Returns an unsubscribe function.                                |
| `mutex()`               | Shared lock. Await lock() and release in finally.                                      |
| `channel(capacity)`     | Local FIFO. Zero pairs sender and receiver directly.                                   |
| `barrier(parties)`      | Local rendezvous. A positive integer sets the group size.                              |
| `signal`                | Optional on lock, send, receive and wait. Aborting a barrier breaks its current group. |

## TypeScript

```ts
function watch(
  state: SharedHandle | FixedBrand | SharedJson<unknown>,
  changed: (version: number) => void,
): () => void
```

```ts
type MutexRelease = (() => void) & { readonly owner: number }

interface Mutex {
  reserveOwner(): number
  lock(options?: { signal?: AbortSignal; owner?: number }): Promise<MutexRelease>
  poison(owner: number): boolean
}

function mutex(): Mutex
```

```ts
interface WaitOptions {
  signal?: AbortSignal
}

interface Channel<T> {
  send(value: T, options?: WaitOptions): Promise<void>
  receive(options?: WaitOptions): Promise<IteratorResult<T, undefined>>
  close(): void
}

function channel<T>(capacity: number): Channel<T>
```

```ts
interface Barrier {
  wait(options?: WaitOptions): Promise<void>
  close(): void
}

function barrier(parties: number): Barrier
```
