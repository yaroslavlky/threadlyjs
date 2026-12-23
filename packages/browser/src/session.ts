import { Connection, ThreadlyError, type Transport } from '@threadlyjs/scheduler'
import { installForwarding, type ForwardName } from './forward.js'
import type { ScriptPlan } from './scripts.js'
import { forwardKey, setupKey, taskKey } from './protocol.js'

/** One dedicated worker with live element references. @experimental */
export interface BrowserSession<Input, Output> {
  /** Resolves after all configured scripts finish loading. */
  readonly ready: Promise<void>

  /** Snapshot cloneable input at submission. Concurrent calls reject with WORKER_BUSY. */
  run(input: Input): Promise<Output>

  /** Wait for calls submitted so far, including forwarded calls. Does not wait for network delivery. */
  flush(): Promise<void>

  /**
   * Reject pending work, restore owned hooks and terminate the worker. Safe to repeat.
   * Any cleanup errors are reported after all release steps have been attempted.
   */
  dispose(): Promise<void>
}

// One connection serves scripts, forwarded calls and the user handler in submission order.
// A failed tag or forwarding operation is terminal. A rejected user handler is recoverable.
export function createSession<Input, Output>(
  port: Transport,
  cleanup: () => void,
  plan: ScriptPlan,
  forward: readonly ForwardName[],
  timeoutMs: number,
): BrowserSession<Input, Output> {
  let running = false
  let pending = 0

  let failure: Error | undefined
  let restore = () => {}
  const cleanupErrors: unknown[] = []

  function release(reason: Error) {
    if (failure) return
    failure = reason

    // Page hooks and listener removal can invoke user code. A failure must not prevent
    // revocation of any other resource or termination of the worker.
    for (const step of [cleanup, restore]) {
      try {
        step()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
  }

  const connection = new Connection(port, release)

  function close(reason: Error = new ThreadlyError('WORKER_CLOSED', 'Worker closed')) {
    release(reason)
    return connection.close(reason)
  }

  function fail(error: Error) {
    // Explicit disposal still observes failures from the shared termination promise.
    void close(error).catch(() => {})
  }

  function expire() {
    const error = new DOMException('Browser run timed out', 'TimeoutError')
    fail(error)
    return error
  }

  // Calls run serially with one timeout budget. Only the head needs a timer.
  async function invoke(key: string, input: unknown, submittedAt: number) {
    if (failure) throw failure

    const remaining = timeoutMs - Math.max(0, Date.now() - submittedAt)
    if (remaining <= 0) throw expire()

    const timer = setTimeout(expire, remaining)

    try {
      return await connection.run(key, input)
    } finally {
      clearTimeout(timer)
    }
  }

  const ready = invoke(setupKey, plan, Date.now()).then(() => {})
  ready.catch(fail)
  let tail = ready

  function send(name: ForwardName, args: unknown[]) {
    if (failure) return

    if (pending >= 64) {
      throw new ThreadlyError('QUEUE_FULL', 'Browser forwarding queue is full')
    }

    const submittedAt = Date.now()
    pending++

    tail = tail.then(async () => {
      try {
        await invoke(forwardKey, { name, args }, submittedAt)
      } finally {
        pending--
      }
    })
    tail.catch(fail)
  }

  try {
    restore = installForwarding(window, forward, send)
  } catch (reason) {
    fail(reason instanceof Error ? reason : new Error('Browser hook installation failed'))
    throw reason
  }

  return {
    ready,

    async run(input) {
      if (failure) throw failure
      if (running) throw new ThreadlyError('WORKER_BUSY', 'Worker already busy')

      // Input getters may call run() or dispose() during structuredClone.
      const submittedAt = Date.now()
      running = true

      try {
        const snapshot = structuredClone(input)
        const result = tail.then(() => invoke(taskKey, snapshot, submittedAt))

        // Only the caller observes handler errors. invoke checks terminal failures.
        tail = result.then(
          () => {},
          () => {},
        )

        return (await result) as Output
      } finally {
        running = false
      }
    },

    async flush() {
      if (failure) throw failure
      await tail
      if (failure) throw failure
    },

    async dispose() {
      await close()
      if (cleanupErrors.length) {
        throw new AggregateError(cleanupErrors, 'Browser session cleanup failed')
      }
    },
  }
}
