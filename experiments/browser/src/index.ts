import {
  capabilities,
  createTransport,
  parentTransport,
  type WorkerSource,
} from '@threadlyjs/runtime'
import { Connection, serve } from '@threadlyjs/scheduler'
import { atomicsRequest, withDom } from './atomics.js'
import { createRegistry, createWindow, type BrowserWindow } from './dom.js'
import { taskKey } from './protocol.js'

export type { BrowserDocument, BrowserElement, BrowserWindow } from './dom.js'

/** Options for a dedicated, trusted module worker. @experimental */
export interface BrowserOptions {
  /** Permit replacing element text and children. Defaults to false. */
  allowWrites?: boolean
  /** Maximum distinct elements retained until disposal. Defaults to 1,024. */
  maxElements?: number
  /** Milliseconds per run including startup. Expiry closes the session. Defaults to 10,000. */
  timeoutMs?: number
}

/** One dedicated worker with live element references. @experimental */
export interface BrowserSession<Input, Output> {
  /** Snapshot cloneable input at submission. Concurrent calls reject with WORKER_BUSY. */
  run(input: Input): Promise<Output>
  /** Reject pending calls, release references and terminate the worker. Safe to repeat. */
  dispose(): Promise<void>
}

function positiveInteger(value: number, name: string) {
  if (!Number.isInteger(value) || value <= 0 || value > 2 ** 31 - 1) {
    throw new RangeError(name + ' must be an integer from 1 to 2147483647')
  }

  return value
}

/**
 * Start a dedicated module worker on a cross-origin isolated page.
 * The caller owns the session. Input and output types describe the worker contract.
 * @experimental
 * @example
 * const session = browserWorker<void, string>(new URL('./worker.js', import.meta.url))
 * try { console.log(await session.run()) } finally { await session.dispose() }
 */
export function browserWorker<Input = void, Output = unknown>(
  source: WorkerSource,
  options: BrowserOptions = {},
): BrowserSession<Input, Output> {
  if (
    typeof document === 'undefined' ||
    !globalThis.crossOriginIsolated ||
    !capabilities().sharedMemory
  ) {
    throw new Error('Browser workers require a cross-origin isolated page with shared memory')
  }

  const timeoutMs = positiveInteger(options.timeoutMs ?? 10_000, 'timeoutMs')
  const limit = positiveInteger(options.maxElements ?? 1024, 'maxElements')

  const registry = createRegistry(document, options.allowWrites === true, limit)
  const port = withDom(createTransport(source), registry.execute)
  const connection = new Connection(port, registry.clear)

  return {
    async run(input) {
      const timer = setTimeout(() => {
        registry.clear()
        void connection.close(new DOMException('Browser run timed out', 'TimeoutError'))
      }, timeoutMs)

      try {
        const snapshot = connection.isReady ? input : structuredClone(input)
        return (await connection.run(taskKey, snapshot)) as Output
      } finally {
        clearTimeout(timer)
      }
    },

    dispose() {
      registry.clear()
      return connection.close()
    },
  }
}

/**
 * Register one handler in a dedicated browser worker. Only the worker may wait.
 * Each synchronous DOM access times out after 5,000 ms. Completed writes are not rolled back.
 * @experimental
 * @example
 * serveBrowser(({ document }) => document.title)
 */
export function serveBrowser<Input = void, Output = unknown>(
  handler: (window: BrowserWindow, input: Input) => Output,
): void {
  if (
    !globalThis.crossOriginIsolated ||
    !capabilities().blocking ||
    typeof document !== 'undefined'
  ) {
    throw new Error('serveBrowser requires a cross-origin isolated worker')
  }

  const port = parentTransport()
  const window = createWindow(atomicsRequest(port, 5000))

  serve(port, { [taskKey]: (input) => handler(window, input as Input) })
}
