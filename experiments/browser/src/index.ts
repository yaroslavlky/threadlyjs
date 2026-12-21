import {
  capabilities,
  createTransport,
  parentTransport,
  type WorkerSource,
} from '@threadlyjs/runtime'
import { serve } from '@threadlyjs/scheduler'
import { atomicsRequest, withDom } from './atomics.js'
import { createRegistry, createWindow, type BrowserWindow } from './dom.js'
import { executeEnvironment, type EnvironmentOptions } from './environment.js'
import { hostEvents, workerEvents } from './events.js'
import type { ForwardName } from './forward.js'
import { forwardKey, setupKey, taskKey } from './protocol.js'
import { forwardCall, loadScripts, scriptUrls } from './scripts.js'
import { createSession, type BrowserSession } from './session.js'

export type { BrowserDocument, BrowserElement, BrowserWindow } from './dom.js'
export type { BrowserEnvironment, BrowserStorage, EnvironmentOptions } from './environment.js'
export type { BrowserEvent, BrowserEvents, BrowserEventType } from './events.js'
export type { ForwardName } from './forward.js'
export type { BrowserSession } from './session.js'

/** Options for a dedicated, trusted module worker. @experimental */
export interface BrowserOptions extends EnvironmentOptions {
  /** Permit replacing element text and children. Defaults to false. */
  allowWrites?: boolean

  /** Permit passive event subscriptions on window and document. Defaults to false. */
  events?: boolean

  /** Trusted module URLs to import in order with worker-local window and document. Defaults to none. */
  scripts?: readonly URL[]

  /** Page calls to relay in order to the worker. Defaults to none. */
  forward?: readonly ForwardName[]

  /** Maximum distinct elements retained until disposal. Defaults to 1,024. */
  maxElements?: number

  /** Milliseconds per run including startup. Expiry closes the session. Defaults to 10,000. */
  timeoutMs?: number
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
  const scripts = scriptUrls(options.scripts ?? [], new URL(document.URL))
  const permissions = { storage: options.storage === true, cookies: options.cookies === true }

  const registry = createRegistry(document, options.allowWrites === true, limit)
  const transport = createTransport(source)
  const events = hostEvents(document, transport, options.events === true)

  const port = withDom(transport, (operation) => {
    switch (operation.kind) {
      case 'event':
        return events.execute(operation)
      case 'get':
      case 'set':
      case 'call':
        return registry.execute(operation)
      default:
        return executeEnvironment(document, permissions, operation)
    }
  })

  function cleanup() {
    events.clear()
    registry.clear()
  }

  return createSession<Input, Output>(port, cleanup, scripts, options.forward ?? [], timeoutMs)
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
  const request = atomicsRequest(port, 5000)
  const events = workerEvents(request)
  const window = createWindow(request, events)

  serve(events.wrap(port), {
    [setupKey]: (urls) => loadScripts(window, urls as string[]),
    [forwardKey]: async (input) => {
      const { name, args } = input as { name: ForwardName; args: unknown[] }

      await forwardCall(window, name, args)
    },
    [taskKey]: (input) => handler(window, input as Input),
  })
}
