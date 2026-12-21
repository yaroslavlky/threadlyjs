import { Connection, ThreadlyError, type Transport } from '@threadlyjs/scheduler'
import { installForwarding, type ForwardName } from './forward.js'
import { forwardKey, setupKey, taskKey } from './protocol.js'

/** One dedicated worker with live element references. @experimental */
export interface BrowserSession<Input, Output> {
  /** Resolves after all configured modules finish loading. */
  readonly ready: Promise<void>

  /** Snapshot cloneable input at submission. Concurrent calls reject with WORKER_BUSY. */
  run(input: Input): Promise<Output>

  /** Wait for calls submitted so far, including forwarded calls. Does not wait for network delivery. */
  flush(): Promise<void>

  /** Reject pending calls, restore hooks and terminate the worker. Safe to repeat. */
  dispose(): Promise<void>
}

// One connection serves scripts, forwarded calls and the user handler in submission order.
// A failed tag or forwarding operation is terminal. A rejected user handler is recoverable.
export function createSession<Input, Output>(
  port: Transport,
  cleanup: () => void,
  scripts: string[],
  forward: readonly ForwardName[],
  timeoutMs: number,
): BrowserSession<Input, Output> {
  let running = false
  let pending = 0

  let failure: Error | undefined
  let restore = () => {}

  function release(reason: Error) {
    if (failure) return
    failure = reason

    restore()
    cleanup()
  }

  const connection = new Connection(port, release)

  function close(reason: Error = new ThreadlyError('WORKER_CLOSED', 'Worker closed')) {
    release(reason)
    return connection.close(reason)
  }

  async function bounded<T>(result: Promise<T>): Promise<T> {
    const timer = setTimeout(() => {
      void close(new DOMException('Browser run timed out', 'TimeoutError'))
    }, timeoutMs)

    try {
      return await result
    } finally {
      clearTimeout(timer)
    }
  }

  function fail(error: Error) {
    void close(error)
  }

  const ready = bounded(connection.run(setupKey, scripts)).then(() => {})
  ready.catch(fail)
  let tail = ready

  function send(name: ForwardName, args: unknown[]) {
    if (pending >= 64) {
      throw new ThreadlyError('QUEUE_FULL', 'Browser forwarding queue is full')
    }

    pending++
    tail = tail.then(async () => {
      await bounded(connection.run(forwardKey, { name, args }))
      pending--
    })
    tail.catch(fail)
  }

  try {
    restore = installForwarding(window, forward, send)
  } catch (reason) {
    void close()
    throw reason
  }

  return {
    ready,

    async run(input) {
      if (failure) throw failure
      if (running) throw new ThreadlyError('WORKER_BUSY', 'Worker already busy')

      const snapshot = structuredClone(input)
      running = true

      const result = tail.then(() => connection.run(taskKey, snapshot))
      tail = result.then(
        () => {},
        () => {},
      )

      try {
        return (await bounded(result)) as Output
      } finally {
        running = false
      }
    },

    async flush() {
      if (failure) throw failure
      await tail
      if (failure) throw failure
    },

    dispose() {
      return close()
    },
  }
}
