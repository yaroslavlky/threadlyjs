const waitIntervalMs = 25

export function waitForWord(
  words: Int32Array<SharedArrayBuffer>,
  index: number,
  expected: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted()
  const waiting =
    typeof Atomics.waitAsync === 'function'
      ? Atomics.waitAsync(words, index, expected, waitIntervalMs)
      : undefined
  if (waiting?.async === false || (!waiting && Atomics.load(words, index) !== expected)) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      cleanup()
      reject(signal?.reason)
    }
    const finish = () => {
      cleanup()
      resolve()
    }
    // Native waits do not keep a Node worker's event loop alive.
    const timer = setTimeout(finish, waitIntervalMs)
    signal?.addEventListener('abort', abort, { once: true })
    if (waiting) void waiting.value.then(finish)
  })
}
