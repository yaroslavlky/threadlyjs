import { capabilities, parentTransport, registerWorkerService } from '@threadlyjs/runtime'
import { atomicsRequest, respond } from './atomics.js'
import type { DomDocument } from './dom.js'
import type { BrowserEnvironment, EnvironmentOptions } from './environment.js'
import { createProxyRegistry } from './proxy/host.js'
import { createProxyWindow } from './proxy/worker.js'
import type { BrowserEvents } from './events.js'
import { taskEventClient, taskEventHost } from './task-events.js'
import type { SyncRequest } from './protocol.js'

const service = 'threadly.service.dom@1'
const pages = new Map<
  string,
  { execute: SyncRequest; events: ReturnType<typeof taskEventHost> | undefined }
>()
let registered = false

/** Host permissions and resource limits for one DOM bridge. @experimental */
export interface DomOptions extends EnvironmentOptions {
  /** Allow DOM writes and mutating methods for trusted code. Defaults to false. */
  allowWrites?: boolean

  /** Permit passive page events, animation frames and observers. Defaults to false. */
  events?: boolean

  /** Maximum distinct remote objects retained until disposal. Defaults to 1,024. */
  maxElements?: number
}

/** Cloneable capability. Pass only to trusted tasks and actors. @experimental */
export interface DomHandle {
  /** Opaque identifier. Anyone holding a copy can use the grant until disposal. */
  readonly token: string
}

/** Host-owned access to a page. No worker is started by the bridge. @experimental */
export interface DomBridge {
  /** Pass this value to a task or actor, keeping the bridge itself on the page. */
  readonly handle: DomHandle

  /** Revoke all copies and release retained elements. Safe to repeat. */
  dispose(): void
}

/** Live page APIs for a worker using an active DOM handle. @experimental */
export interface TaskDom extends BrowserEnvironment, BrowserEvents {
  /** Synchronous document access using the permissions attached to this handle. */
  readonly document: DomDocument

  /** Schedule a one-shot page animation frame. Requires the events grant. */
  requestAnimationFrame(callback: (timeMs: number) => void): number

  /** Cancel a pending frame scheduled on this view. Unknown handles are ignored. */
  cancelAnimationFrame(id: number): void
}

// WebWorker-only consumers do not have the DOM library in their type environment.
/** Native DOM typings where available. Only permitted members work. @experimental */
export type ProxyWindow = (typeof globalThis extends { window: infer W } ? W : unknown) & TaskDom

export function positiveInteger(value: number, name: string) {
  if (!Number.isInteger(value) || value <= 0 || value > 2 ** 31 - 1) {
    throw new RangeError(name + ' must be an integer from 1 to 2147483647')
  }

  return value
}

export function createPage(options: DomOptions, dedicated = false) {
  if (
    typeof document === 'undefined' ||
    !globalThis.crossOriginIsolated ||
    !capabilities().sharedMemory
  ) {
    throw new Error('Browser workers require a cross-origin isolated page with shared memory')
  }

  const limit = positiveInteger(options.maxElements ?? 1024, 'maxElements')
  const permissions = { storage: options.storage === true, cookies: options.cookies === true }
  const allowWrites = options.allowWrites === true
  const registry = createProxyRegistry(document, { ...permissions, allowWrites }, limit, dedicated)

  const execute: SyncRequest = (operation) => {
    if (operation.kind !== 'proxy') throw new TypeError('Expected a proxy operation')

    return registry.execute(operation)
  }

  return {
    execute,
    clear: registry.clear,
    resolveTarget: registry.resolveTarget,
    encodeTarget: registry.encodeTarget,
  }
}

// The router stays available to reject revoked handles without failing the pool's RPC channel.
function route(message: unknown, signal: AbortSignal) {
  respond(message, (operation) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('token' in message) ||
      typeof message.token !== 'string'
    ) {
      throw new TypeError('Invalid DOM handle')
    }

    const page = pages.get(message.token)
    if (!page) throw new Error('Browser DOM bridge closed')

    if (operation.kind === 'event') {
      if (!page.events) throw new Error('Browser events are disabled')
      return page.events.connect(message, signal, operation)
    }

    return page.execute(operation)
  })
}

/**
 * Grant explicit page access to ordinary Threadly workers. Dispose after the last user.
 * Requires cross-origin isolation. Each handle has independent permissions and node limits.
 * Event subscriptions live until removal, worker termination or bridge disposal.
 * @experimental
 * @example
 * const bridge = createDomBridge()
 * try { await readTitle(bridge.handle) } finally { bridge.dispose() }
 */
export function createDomBridge(options: DomOptions = {}): DomBridge {
  const page = createPage(options)

  if (!registered) {
    registerWorkerService(service, route)
    registered = true
  }

  const token = crypto.randomUUID()
  const events = options.events === true ? taskEventHost(page) : undefined
  pages.set(token, { execute: page.execute, events })

  return {
    handle: Object.freeze({ token }),
    dispose() {
      pages.delete(token)
      page.clear()
      events?.clear()
    },
  }
}

/**
 * Open a synchronous view inside a browser worker. No globals are installed.
 * Each host operation waits up to 5,000 ms and checks that the grant is still active.
 * @experimental
 * @example
 * const readTitle = thread((handle: DomHandle) => getDom(handle).document.title)
 */
export function getDom(handle: DomHandle): ProxyWindow {
  if (
    !globalThis.crossOriginIsolated ||
    !capabilities().blocking ||
    typeof document !== 'undefined'
  ) {
    throw new Error('getDom requires a cross-origin isolated worker')
  }

  const token = handle?.token
  if (typeof token !== 'string' || !token) throw new TypeError('Invalid DOM handle')

  const request = atomicsRequest(parentTransport(), 5000, { type: service, token })

  return createProxyWindow(request, taskEventClient(service, token)) as ProxyWindow
}
