export interface WaitOptions {
  /** Stop waiting or admitting new work. Active parallel calls still drain. */
  signal?: AbortSignal
}

export interface Waiter<Value, Result> {
  value: Value
  resolve(result: Result): void
  reject(reason: unknown): void
}

export function wait<Value, Result>(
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
