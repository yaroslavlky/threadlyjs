import { wait, type Waiter, type WaitOptions } from './waiter.js'

/**
 * A FIFO queue for local asynchronous tasks.
 * @experimental
 */
export interface Channel<T> {
  /** Wait for space or a receiver. Rejects if closed or aborted before admission. */
  send(value: T, options?: WaitOptions): Promise<void>
  /** Wait for a value. Returns a completed iterator result once closed and drained. */
  receive(options?: WaitOptions): Promise<IteratorResult<T, undefined>>
  /** Reject pending sends and let receivers consume the remaining buffer. */
  close(): void
}

/**
 * Create a channel in this isolate. A capacity of zero pairs each sender with a receiver.
 * Do not pass the handle to a worker.
 *
 * @example
 * ```ts
 * const messages = channel<string>(1)
 * await messages.send('ready')
 * messages.close()
 * const next = await messages.receive()
 * ```
 * @experimental
 */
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
