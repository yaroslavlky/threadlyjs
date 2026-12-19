import { type WaitOptions } from './waiter.js'

/** Limits admission of calls made by parallel(). */
export interface ParallelOptions extends WaitOptions {
  /** Maximum active calls. Defaults to three. */
  concurrency?: number
}

/**
 * Run a bounded number of calls at a time and return results in input order.
 * Failure or abort stops admission. Active calls settle before rejection.
 * Pass a task created by {@link thread} to run work in workers.
 *
 * @example
 * ```ts
 * const square = thread((n: number) => n * n)
 * const squares = await parallel([2, 3, 4], square, { concurrency: 2 })
 * ```
 */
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
