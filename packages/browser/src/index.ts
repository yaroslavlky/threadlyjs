import {
  capabilities,
  createTransport,
  parentTransport,
  type WorkerSource,
} from '@threadlyjs/runtime'
import { serve } from '@threadlyjs/scheduler'
import { atomicsRequest, withDom } from './atomics.js'
import { createPage, positiveInteger, type DomOptions, type ProxyWindow } from './bridge.js'
import { createWindow, type BrowserWindow } from './dom.js'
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
  const page = createPage(options)
  const timeoutMs = positiveInteger(options.timeoutMs ?? 10_000, 'timeoutMs')
  const scripts = scriptUrls(options.scripts ?? [], new URL(document.URL))
  const forward = options.forward ?? []
  const enabled = options.events === true

  const transport = createTransport(source)
  const events = hostEvents(document, transport, enabled, page.resolveTarget)
  const port = withDom(transport, (operation) =>
    operation.kind === 'event' ? events.execute(operation) : page.execute(operation),
  )

  function cleanup() {
    events.clear()
    page.clear()
  }

  return createSession<Input, Output>(port, cleanup, scripts, forward, timeoutMs, page.mode)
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
  options?: { mode?: 'proxy' },
): void
export function serveBrowser<Input = void, Output = unknown>(
  handler: (window: BrowserWindow, input: Input) => Output | PromiseLike<Output>,
  options: { mode: 'facade' },
): void
export function serveBrowser<Input = void, Output = unknown>(
  handler: (window: ProxyWindow & BrowserWindow, input: Input) => Output | PromiseLike<Output>,
  options?: Pick<DomOptions, 'mode'>,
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
  let window: BrowserWindow

  serve(events.wrap(port), {
    [setupKey]: (input) => {
      const { mode, scripts } = input as { mode: DomOptions['mode']; scripts: string[] }
      if (options?.mode && options.mode !== mode) throw new Error('Browser mode mismatch')

      window =
        mode === 'facade'
          ? createWindow(request, events)
          : (createProxyWindow(request, events) as BrowserWindow)

      return loadScripts(window, scripts)
    },
    [forwardKey]: async (input) => {
      const { name, args } = input as { name: ForwardName; args: unknown[] }

      await forwardCall(window, name, args)
    },
    [taskKey]: (input) => handler(window as ProxyWindow & BrowserWindow, input as Input),
  })
}
