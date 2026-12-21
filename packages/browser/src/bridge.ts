import { capabilities, parentTransport, registerWorkerService } from '@threadlyjs/runtime'
import { atomicsRequest, respond } from './atomics.js'
import { createDocument, createRegistry, type DomDocument } from './dom.js'
import {
  createEnvironment,
  executeEnvironment,
  type BrowserEnvironment,
  type EnvironmentOptions,
} from './environment.js'
import { createProxyRegistry } from './proxy/host.js'
import { createProxyWindow } from './proxy/worker.js'
import type { SyncRequest } from './protocol.js'

const service = 'threadly.service.dom@1'
const pages = new Map<string, SyncRequest>()
let registered = false

/** Host permissions and resource limits for one DOM bridge. @experimental */
export interface DomOptions extends EnvironmentOptions {
  /** Dynamic access by default. Select facade for the small fixed API. */
  mode?: 'proxy' | 'facade'

  /** Allow DOM writes and mutating methods for trusted code. Defaults to false. */
  allowWrites?: boolean

  /** Maximum distinct remote objects retained until disposal. Defaults to 1,024. */
  maxElements?: number
}

/** Cloneable capability. Pass only to trusted tasks and actors. @experimental */
export interface DomHandle<Mode extends 'proxy' | 'facade' = 'proxy'> {
  /** Opaque identifier. Anyone holding a copy can use the grant until disposal. */
  readonly token: string
  /** Select the worker view. The host independently enforces the original grant. */
  readonly mode: Mode
}

/** Host-owned access to a page. No worker is started by the bridge. @experimental */
export interface DomBridge<Mode extends 'proxy' | 'facade' = 'proxy'> {
  /** Pass this value to a task or actor, keeping the bridge itself on the page. */
  readonly handle: DomHandle<Mode>

  /** Revoke all copies and release retained elements. Safe to repeat. */
  dispose(): void
}

/** Live page APIs in an ordinary worker, without session event listeners or scripts. @experimental */
export interface TaskDom extends BrowserEnvironment {
  /** Synchronous document access using the permissions attached to this handle. */
  readonly document: DomDocument
}

// WebWorker-only consumers do not have the DOM library in their type environment.
/** Native DOM typings where available. Only synchronous, permitted members work. @experimental */
export type ProxyWindow = (typeof globalThis extends { window: infer W } ? W : unknown) & TaskDom

export function positiveInteger(value: number, name: string) {
  if (!Number.isInteger(value) || value <= 0 || value > 2 ** 31 - 1) {
    throw new RangeError(name + ' must be an integer from 1 to 2147483647')
  }

  return value
}

export function createPage(options: DomOptions) {
  if (
    typeof document === 'undefined' ||
    !globalThis.crossOriginIsolated ||
    !capabilities().sharedMemory
  ) {
    throw new Error('Browser workers require a cross-origin isolated page with shared memory')
  }

  const limit = positiveInteger(options.maxElements ?? 1024, 'maxElements')
  const permissions = { storage: options.storage === true, cookies: options.cookies === true }
  const mode = options.mode ?? 'proxy'
  if (mode !== 'proxy' && mode !== 'facade') throw new TypeError('Invalid DOM mode')

  const allowWrites = options.allowWrites === true

  if (mode === 'proxy') {
    const registry = createProxyRegistry(document, { ...permissions, allowWrites }, limit)
    const execute: SyncRequest = (operation) => {
      if (operation.kind !== 'proxy') throw new TypeError('Expected a proxy operation')

      return registry.execute(operation)
    }

    return { mode, execute, clear: registry.clear, resolveTarget: registry.resolveTarget } as const
  }

  const registry = createRegistry(document, allowWrites, limit)

  const execute: SyncRequest = (operation) => {
    switch (operation.kind) {
      case 'proxy':
        throw new Error('DOM proxy is disabled')
      case 'event':
        throw new Error('Events require a dedicated browser session')
      case 'get':
      case 'set':
      case 'call':
        return registry.execute(operation)
      default:
        return executeEnvironment(document, permissions, operation)
    }
  }

  return { mode, execute, clear: registry.clear, resolveTarget: undefined } as const
}

// The router stays available to reject revoked handles without failing the pool's RPC channel.
function route(message: unknown) {
  respond(message, (operation) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('token' in message) ||
      typeof message.token !== 'string'
    ) {
      throw new TypeError('Invalid DOM handle')
    }

    const execute = pages.get(message.token)
    if (!execute) throw new Error('Browser DOM bridge closed')

    return execute(operation)
  })
}

/**
 * Grant explicit page access to ordinary Threadly workers. Dispose after the last user.
 * Requires cross-origin isolation. Each handle has independent permissions and node limits.
 * @experimental
 * @example
 * const bridge = createDomBridge()
 * try { await readTitle(bridge.handle) } finally { bridge.dispose() }
 */
export function createDomBridge(options?: DomOptions & { mode?: 'proxy' }): DomBridge
export function createDomBridge(options: DomOptions & { mode: 'facade' }): DomBridge<'facade'>
export function createDomBridge(options: DomOptions): DomBridge<'proxy' | 'facade'>
export function createDomBridge(options: DomOptions = {}): DomBridge<'proxy' | 'facade'> {
  const page = createPage(options)

  if (!registered) {
    registerWorkerService(service, route)
    registered = true
  }

  const token = crypto.randomUUID()
  pages.set(token, page.execute)

  return {
    handle: Object.freeze({ token, mode: page.mode }),
    dispose() {
      pages.delete(token)
      page.clear()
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
export function getDom(handle: DomHandle): ProxyWindow
export function getDom(handle: DomHandle<'proxy' | 'facade'>): TaskDom
export function getDom(handle: DomHandle<'proxy' | 'facade'>): TaskDom {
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

  if (handle.mode !== 'facade') return createProxyWindow(request) as ProxyWindow

  const environment = createEnvironment(request)
  return Object.assign(environment, { document: createDocument(request, environment.location) })
}
