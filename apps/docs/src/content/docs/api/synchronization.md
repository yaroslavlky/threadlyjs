---
title: 'watch(), mutex(), channel(), barrier()'
---

Protect a stock update with a shared lock. Every participant that needs a consistent pair of fields must take this same lock.

```ts
import { mutex, shared, watch } from '@threadlyjs/core'

const stock = shared({ available: 2, sold: 0 })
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

Observe a [shared record](../shared/), [fixed view](../fixed/) or [JSON document](../shared-json/). The callback receives a version, which may wrap, and several writes can cause one callback. Take a lock or read a JSON snapshot for a consistent view of several fields. Call the returned function to unsubscribe. Passing a value without a supported shared brand throws `TypeError`.

## mutex()

The lock lives in shared memory. Acquire asynchronously and call the release function in `finally`. Acquisition order is unspecified. Omitting `owner` reserves a fresh token. Reuse an explicit token to detect recursion. An anonymous acquire while holding the same mutex waits for release. Cancelling a waiter rejects with the abort reason and leaves the current owner intact. After confirming owner loss, call `poison(owner)` to disable the lock permanently. It returns false when that token no longer holds the lock. Acquires and releases on a poisoned lock fail with `MutexPoisonedError`.

## channel()

```ts
import { channel } from '@threadlyjs/core'

const queue = channel<number>(1)
await queue.send(42)
queue.close()
console.log(await queue.receive()) // { value: 42, done: false }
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
  state: SharedBrand | FixedBrand | SharedJson<unknown>,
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
