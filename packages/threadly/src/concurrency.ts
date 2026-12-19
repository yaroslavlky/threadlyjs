interface WaitOptions {
  signal?: AbortSignal
}

interface Waiter<Value, Result> {
  value: Value
  resolve(result: Result): void
  reject(reason: unknown): void
}

function wait<Value, Result>(
  queue: Set<Waiter<Value, Result>>,
  value: Value,
  signal: AbortSignal | undefined,
  abortGroup?: (reason: unknown) => void,
): Promise<Result> {
  const result = Promise.withResolvers<Result>()

  const finish = () => {
    queue.delete(waiter)
    signal?.removeEventListener('abort', abort)
  }

  const abort = () => {
    if (abortGroup) {
      abortGroup(signal?.reason)
    } else {
      waiter.reject(signal?.reason)
    }
  }

  const waiter: Waiter<Value, Result> = {
    value,
    resolve(value) {
      finish()
      result.resolve(value)
    },
    reject(reason) {
      finish()
      result.reject(reason)
    },
  }

  queue.add(waiter)
  signal?.addEventListener('abort', abort, { once: true })
  return result.promise
}

export interface Channel<T> {
  send(value: T, options?: WaitOptions): Promise<void>
  receive(options?: WaitOptions): Promise<IteratorResult<T, undefined>>
  close(): void
}

/** FIFO communication between asynchronous tasks in the current isolate. */
export function channel<T>(capacity: number): Channel<T> {
  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError('Channel capacity must be a nonnegative safe integer')
  }

  const buffer: T[] = []
  const senders = new Set<Waiter<T, void>>()
  const receivers = new Set<Waiter<undefined, IteratorResult<T, undefined>>>()
  let closed = false

  return {
    async send(value, { signal } = {}) {
      signal?.throwIfAborted()
      if (closed) throw new Error('Channel is closed')

      const receiver = receivers.values().next().value
      if (receiver) {
        receiver.resolve({ done: false, value })
      } else if (buffer.length < capacity) {
        buffer.push(value)
      } else {
        await wait(senders, value, signal)
      }
    },

    async receive({ signal } = {}) {
      signal?.throwIfAborted()
      const sender = senders.values().next().value
      if (buffer.length) {
        const value = buffer.shift() as T
        if (sender) {
          buffer.push(sender.value)
          sender.resolve()
        }
        return { done: false, value }
      }

      if (sender) {
        sender.resolve()
        return { done: false, value: sender.value }
      }

      if (closed) return { done: true, value: undefined }
      return wait(receivers, undefined, signal)
    },

    close() {
      if (closed) return
      closed = true
      const error = new Error('Channel is closed')
      for (const sender of senders) sender.reject(error)
      for (const receiver of receivers) receiver.resolve({ done: true, value: undefined })
    },
  }
}

export interface Barrier {
  wait(options?: WaitOptions): Promise<void>
  close(): void
}

/** Releases one generation when all its parties arrive in the current isolate. */
export function barrier(parties: number): Barrier {
  if (!Number.isSafeInteger(parties) || parties < 1) {
    throw new RangeError('Barrier parties must be a positive safe integer')
  }

  const waiting = new Set<Waiter<undefined, void>>()
  let closed = false

  function rejectGeneration(reason: unknown) {
    for (const waiter of waiting) waiter.reject(reason)
  }

  return {
    async wait({ signal } = {}) {
      signal?.throwIfAborted()
      if (closed) throw new Error('Barrier is closed')

      if (waiting.size + 1 === parties) {
        for (const waiter of waiting) waiter.resolve()
        return
      }
      return wait(waiting, undefined, signal, rejectGeneration)
    },

    close() {
      if (closed) return
      closed = true
      rejectGeneration(new Error('Barrier is closed'))
    },
  }
}

export interface ParallelOptions extends WaitOptions {
  concurrency?: number
}

/** Stops admission on failure or abort and waits for active calls to settle. */
export async function parallel<T, Result>(
  items: readonly T[],
  task: (item: T) => Result,
  { concurrency = 3, signal }: ParallelOptions = {},
): Promise<Awaited<Result>[]> {
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('Parallel concurrency must be a positive safe integer')
  }
  if (typeof task !== 'function') throw new TypeError('Expected a parallel task function')

  const inputs = [...items]
  const output: Awaited<Result>[] = []
  let next = 0
  let failure: { reason: unknown } | undefined

  const fail = (reason: unknown) => {
    failure ??= { reason }
  }
  const abort = () => fail(signal?.reason)

  signal?.throwIfAborted()
  signal?.addEventListener('abort', abort, { once: true })

  const run = async () => {
    while (!failure && next < inputs.length) {
      const index = next++
      try {
        output[index] = await task(inputs[index] as T)
      } catch (reason) {
        fail(reason)
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, inputs.length) }, run))
  } finally {
    signal?.removeEventListener('abort', abort)
  }

  if (failure) throw failure.reason
  return output
}
