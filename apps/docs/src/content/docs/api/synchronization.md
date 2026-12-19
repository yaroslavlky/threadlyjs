---
title: 'watch(), mutex(), channel(), barrier()'
---

## watch()

```ts
function watch(
  state: SharedBrand | FixedBrand | SharedJson<unknown>,
  changed: (version: number) => void,
): () => void
```

Observe a [shared record](../shared/), [fixed view](../fixed/) or [JSON document](../shared-json/). The callback receives a version, which may wrap, and several writes can cause one callback. Take a lock or read a JSON snapshot for a consistent view of several fields. Call the returned function to unsubscribe. Passing a value without a supported shared brand throws `TypeError`.

## mutex()

```ts
type MutexRelease = (() => void) & { readonly owner: number }

interface Mutex {
  reserveOwner(): number
  lock(options?: { signal?: AbortSignal; owner?: number }): Promise<MutexRelease>
  poison(owner: number): boolean
}

function mutex(): Mutex
```

The lock lives in shared memory. Acquire asynchronously and call the release function in `finally`. Acquisition order is unspecified. Omitting `owner` reserves a fresh token. Reuse an explicit token to detect recursion. An anonymous acquire while holding the same mutex waits for release. Cancelling a waiter rejects with the abort reason and leaves the current owner intact. After confirming owner loss, call `poison(owner)` to disable the lock permanently. It returns false when that token no longer holds the lock. Acquires and releases on a poisoned lock fail with `MutexPoisonedError`.

## channel()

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

**Experimental.** FIFO within a single JavaScript isolate. Capacity is a nonnegative safe integer. Zero pairs sender and receiver directly. A full buffer makes `send()` wait. Closing rejects pending and future sends and lets receivers drain remaining values before returning `{ done: true, value: undefined }`. Abort rejects the individual wait. Invalid capacity throws `RangeError`.

## barrier()

```ts
interface Barrier {
  wait(options?: WaitOptions): Promise<void>
  close(): void
}

function barrier(parties: number): Barrier
```

**Experimental.** Release a generation once `parties` arrivals are waiting in the same isolate. `parties` must be a positive safe integer or construction throws `RangeError`. Aborting a pending arrival rejects that generation. The next arrival starts a new one. Closing rejects pending and future arrivals. Channel and barrier handles stay on the creating isolate.
