import { wait, type Waiter, type WaitOptions } from './waiter.js'

/**
 * A reusable rendezvous within one isolate.
 * @experimental
 */
export interface Barrier {
  /** Join the generation. Aborting a pending arrival rejects all its current waiters. */
  wait(options?: WaitOptions): Promise<void>
  /** Reject pending and future arrivals. */
  close(): void
}

/**
 * Release a generation together when the given number of local tasks arrive.
 * The next arrival starts a new generation.
 *
 * @example
 * ```ts
 * const ready = barrier(2)
 * await Promise.all([ready.wait(), ready.wait()])
 * ```
 * @experimental
 */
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
