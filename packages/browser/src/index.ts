import type { WorkerSource } from '@threadlyjs/runtime'
import { withDom } from './atomics.js'
import { createPage, positiveInteger, type DomOptions } from './bridge.js'
import { openChannel } from './channel.js'
import { hostEvents } from './events.js'
import type { ForwardName } from './forward.js'
import { scriptPlan, type ScriptOptions } from './scripts.js'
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
export type { BrowserScript } from './scripts.js'
export { serveBrowser } from './classic-runtime.js'

/** Options for a dedicated, trusted browser worker. @experimental */
export interface BrowserOptions extends DomOptions, ScriptOptions {
  /** Page calls to relay in order to the worker. Defaults to none. */
  forward?: readonly ForwardName[]

  /** Milliseconds per call including time in the queue. Expiry closes the session. Defaults to 10,000. */
  timeoutMs?: number
}

/**
 * Start a dedicated worker on a cross-origin isolated page.
 * `@threadlyjs/browser/classic.js` needs its sibling `classic-runtime.js` at the same path.
 * This built-in entry supports scripts and forwarding. For run(), supply a serveBrowser entry.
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
  const plan = scriptPlan(options, new URL(document.URL))
  const forward = options.forward ?? []
  const enabled = options.events === true

  const transport = openChannel(source, plan.type)
  const events = hostEvents(document, transport, enabled, page.resolveTarget, page.encodeTarget)
  const port = withDom(events.wrap(transport), (operation) =>
    operation.kind === 'event' ? events.execute(operation) : page.execute(operation),
  )

  function cleanup() {
    page.clear()
    events.clear()
  }

  return createSession<Input, Output>(port, cleanup, plan, forward, timeoutMs)
}
