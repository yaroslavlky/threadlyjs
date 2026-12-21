import { capabilities, type WorkerSource } from '@threadlyjs/runtime'
import { serve, type Transport } from '@threadlyjs/scheduler'
import { atomicsRequest, withDom } from './atomics.js'
import { createPage, positiveInteger, type DomOptions, type ProxyWindow } from './bridge.js'
import { acceptChannel, openChannel } from './channel.js'
import type { BrowserWindow } from './dom.js'
import { hostEvents, workerEvents } from './events.js'
import type { ForwardName } from './forward.js'
import { forwardKey, setupKey, taskKey } from './protocol.js'
import { createProxyWindow } from './proxy/worker.js'
import { forwardCall, loadScripts, scriptUrls } from './scripts.js'
import { createSession, type BrowserSession } from './session.js'

export {
  createDomBridge,
  getDom,
  type DomBridge,
  type DomHandle,
  type DomOptions,
  type TaskDom,
  type ProxyWindow,
} from './bridge.js'
export type { BrowserDocument, BrowserElement, BrowserWindow, DomDocument } from './dom.js'
export type { BrowserEnvironment, BrowserStorage, EnvironmentOptions } from './environment.js'
export type { BrowserEvent, BrowserEvents, BrowserEventType } from './events.js'
export type { ForwardName } from './forward.js'
export type { BrowserSession } from './session.js'

/** Options for a dedicated, trusted module worker. @experimental */
export interface BrowserOptions extends DomOptions {
  /** Permit passive events on window, document and proxied event targets. Defaults to false. */
  events?: boolean

  /** Trusted module URLs to import in order with worker-local window and document. Defaults to none. */
  scripts?: readonly URL[]

  /** Page calls to relay in order to the worker. Defaults to none. */
  forward?: readonly ForwardName[]

  /** Milliseconds per call including time in the queue. Expiry closes the session. Defaults to 10,000. */
  timeoutMs?: number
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
  const page = createPage(options, true)
  const timeoutMs = positiveInteger(options.timeoutMs ?? 10_000, 'timeoutMs')
  const scripts = scriptUrls(options.scripts ?? [], new URL(document.URL))
  const forward = options.forward ?? []
  const enabled = options.events === true

  const transport = openChannel(source)
  const events = hostEvents(document, transport, enabled, page.resolveTarget)
  const port = withDom(events.wrap(transport), (operation) =>
    operation.kind === 'event' ? events.execute(operation) : page.execute(operation),
  )

  function cleanup() {
    page.clear()
    events.clear()
  }

  return createSession<Input, Output>(port, cleanup, scripts, forward, timeoutMs)
}

/**
 * Register one handler in a dedicated browser worker. Only the worker may wait.
 * Each synchronous DOM access times out after 5,000 ms. Completed writes are not rolled back.
 * @experimental
 * @example
 * serveBrowser(({ document }) => document.title)
 */
export function serveBrowser<Input = void, Output = unknown>(
  handler: (window: ProxyWindow & BrowserWindow, input: Input) => Output | PromiseLike<Output>,
): void {
  if (
    !globalThis.crossOriginIsolated ||
    !capabilities().blocking ||
    typeof document !== 'undefined'
  ) {
    throw new Error('serveBrowser requires a cross-origin isolated worker')
  }

  acceptChannel((port) => startSession(port, handler))
}

function startSession<Input, Output>(
  port: Transport,
  handler: (window: ProxyWindow & BrowserWindow, input: Input) => Output | PromiseLike<Output>,
) {
  const request = atomicsRequest(port, 5000)
  const events = workerEvents(request)
  const window = createProxyWindow(request, events) as ProxyWindow & BrowserWindow

  serve(events.wrap(port), {
    [setupKey]: (input) => {
      const { scripts } = input as { scripts: string[] }
      return loadScripts(window, scripts)
    },
    [forwardKey]: async (input) => {
      const { name, args } = input as { name: ForwardName; args: unknown[] }

      await forwardCall(window, name, args)
    },
    [taskKey]: (input) => handler(window, input as Input),
  })
}
