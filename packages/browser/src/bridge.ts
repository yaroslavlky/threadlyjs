import { capabilities, parentTransport, registerWorkerService } from '@threadlyjs/runtime'
import { atomicsRequest, respond } from './atomics.js'
import { createDocument, createRegistry, type DomDocument } from './dom.js'
import {
  createEnvironment,
  executeEnvironment,
  type BrowserEnvironment,
  type EnvironmentOptions,
} from './environment.js'
import type { SyncRequest } from './protocol.js'

const service = 'threadly.service.dom@1'
const pages = new Map<string, SyncRequest>()
let registered = false

/** Host permissions and resource limits for one DOM bridge. @experimental */
export interface DomOptions extends EnvironmentOptions {
  /** Permit changing the document title and replacing element text and children. Defaults to false. */
  allowWrites?: boolean

  /** Maximum distinct elements retained until disposal. Defaults to 1,024. */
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

/** Live page APIs in an ordinary worker, without session event listeners or scripts. @experimental */
export interface TaskDom extends BrowserEnvironment {
  /** Synchronous document access using the permissions attached to this handle. */
  readonly document: DomDocument
}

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
  const registry = createRegistry(document, options.allowWrites === true, limit)

  const execute: SyncRequest = (operation) => {
    switch (operation.kind) {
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

  return { execute, clear: registry.clear }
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
export function createDomBridge(options: DomOptions = {}): DomBridge {
  const page = createPage(options)

  if (!registered) {
    registerWorkerService(service, route)
    registered = true
  }

  const token = crypto.randomUUID()
  pages.set(token, page.execute)

  return {
    handle: Object.freeze({ token }),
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
export function getDom(handle: DomHandle): TaskDom {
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

  const environment = createEnvironment(request)
  return Object.assign(environment, { document: createDocument(request, environment.location) })
}
