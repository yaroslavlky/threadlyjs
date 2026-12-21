import { createEnvironment } from '../environment.js'
import type { workerEvents } from '../events.js'
import type { SyncRequest } from '../protocol.js'
import {
  argumentBudget,
  depthLimit,
  plain,
  documentId,
  windowId,
  type Argument,
  type ProxyResult,
} from './protocol.js'

type Events = ReturnType<typeof workerEvents>
type Ref = Extract<ProxyResult, { kind: 'ref' }>

// A remote object is never a dictionary argument, even when it came from another grant.
const remote = new WeakSet<object>()

// Reuse the reference, never its property values or a layout measurement.
const stableWindowObjects = new Set([
  'document',
  'location',
  'navigator',
  'screen',
  'performance',
  'history',
])

export function createProxyWindow(request: SyncRequest, events?: Events) {
  const proxies = new Map<number, object>()
  const ids = new WeakMap<object, number>()
  const stable = new Map<string, object>()
  let navigatorId: number | undefined

  const { Date, Math, isFinite, isNaN, setTimeout, clearTimeout, setInterval, clearInterval } =
    createEnvironment(request)
  const globals = Object.assign(Object.create(null) as Record<string, unknown>, {
    Date,
    Math,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    JSON,
    Promise,
    Map,
    Set,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    parseInt,
    parseFloat,
    dataLayer: [],
    gtag: undefined,
    ym: undefined,
  })

  function encode(input: unknown): Argument {
    let remaining = argumentBudget

    function visit(value: unknown, depth: number): Argument {
      if (--remaining < 0 || depth > depthLimit) {
        throw new RangeError('Browser argument limit exceeded')
      }
      if (
        value === undefined ||
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        typeof value === 'number'
      ) {
        return value
      }

      if (typeof value !== 'object') throw new TypeError('Unsupported browser argument')

      const id = ids.get(value)
      if (id !== undefined) return { kind: 'ref', id }
      if (remote.has(value)) throw new TypeError('Foreign browser reference')

      function field(object: object, key: string | number) {
        const descriptor = Object.getOwnPropertyDescriptor(object, key)
        if (!descriptor) return visit(undefined, depth + 1)
        if (!('value' in descriptor)) throw new TypeError('Expected data properties')

        return visit(descriptor.value, depth + 1)
      }

      if (Array.isArray(value)) {
        if (value.length > remaining) throw new RangeError('Browser argument limit exceeded')
        return Array.from({ length: value.length }, (_, index) => field(value, index))
      }

      if (!plain(value)) throw new TypeError('Expected a plain browser argument')

      const fields: Record<string, Argument> = Object.create(null)
      for (const key of Object.keys(value)) fields[key] = field(value, key)

      return { kind: 'record', fields }
    }

    return visit(input, 0)
  }

  function decode(value: ReturnType<SyncRequest>): unknown {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) throw new TypeError('Unexpected browser response')

    switch (value.kind) {
      case 'ref':
        return reference(value)
      case 'undefined':
        return undefined
      case 'number':
        return Number(value.value)
      default:
        throw new TypeError('Unexpected browser response')
    }
  }

  function reference({ id, iterable, eventTarget }: Ref): object {
    const cached = proxies.get(id)
    if (cached) return cached

    const local = id === windowId ? globals : (Object.create(null) as Record<string, unknown>)
    if (eventTarget && events) {
      if (id === windowId) Object.assign(local, events.window)
      else if (id === documentId) Object.assign(local, events.document)
      else Object.assign(local, events.forTarget(id))
    }

    const methods = new Map<string, (...args: unknown[]) => unknown>()

    function method(key: string) {
      const cached = methods.get(key)
      if (cached) return cached

      const call = (...args: unknown[]) =>
        decode(
          request({
            kind: 'proxy',
            action: 'call',
            id,
            key,
            args: encode(args) as Argument[],
          }),
        )

      methods.set(key, call)
      return call
    }

    const proxy: object = new Proxy(Object.create(null) as object, {
      get(_, key) {
        if (key === Symbol.iterator && iterable) return Array.prototype.values
        if (key === Symbol.toPrimitive) return () => method('toString')()
        if (typeof key !== 'string' || key === 'then') return undefined
        if (id === windowId && key === 'postMessage') return undefined

        // High-entropy hints return a Promise. Only offer the worker's own implementation.
        if (id === navigatorId && key === 'userAgentData') {
          return Reflect.get(globalThis.navigator, key)
        }

        if (id === windowId && stable.has(key)) return stable.get(key)
        if (Object.hasOwn(local, key)) return local[key]
        if (methods.has(key)) return methods.get(key)

        const value = request({ kind: 'proxy', action: 'get', id, key })
        if (value && typeof value === 'object' && 'kind' in value && value.kind === 'method') {
          // Keep callbacks and iterators in this worker. Indexed reads go through the same registry.
          if (iterable && ['forEach', 'keys', 'values', 'entries'].includes(key)) {
            return Reflect.get(Array.prototype, key)
          }

          return method(key)
        }

        if (
          id === windowId &&
          stableWindowObjects.has(key) &&
          value &&
          typeof value === 'object' &&
          'kind' in value &&
          value.kind === 'ref'
        ) {
          if (key === 'navigator') navigatorId = value.id

          const result = reference(value)
          stable.set(key, result)
          return result
        }

        return decode(value)
      },

      set(_, key, value) {
        if (typeof key !== 'string') return false
        // Analytics modules keep their own globals and callbacks in the worker.
        if (id === windowId && (Object.hasOwn(local, key) || !Reflect.has(proxy, key))) {
          local[key] = value
          return true
        }

        methods.delete(key)
        return request({ kind: 'proxy', action: 'set', id, key, value: encode(value) }) === true
      },

      has(_, key) {
        if (key === Symbol.iterator) return iterable
        if (id === windowId && key === 'postMessage') return false
        if (id === navigatorId && key === 'userAgentData') return key in globalThis.navigator
        if (Object.hasOwn(local, key)) return true
        return (
          typeof key === 'string' && request({ kind: 'proxy', action: 'has', id, key }) === true
        )
      },

      deleteProperty(_, key) {
        if (Object.hasOwn(local, key)) return Reflect.deleteProperty(local, key)
        if (id === windowId) return !Reflect.has(proxy, key)
        if (typeof key === 'string') methods.delete(key)
        return (
          typeof key === 'string' && request({ kind: 'proxy', action: 'delete', id, key }) === true
        )
      },

      ownKeys() {
        const value = request({ kind: 'proxy', action: 'keys', id })
        if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'keys') {
          throw new TypeError('Expected browser object keys')
        }

        return [...new Set([...Object.keys(local), ...value.keys])]
      },

      getOwnPropertyDescriptor(_, key) {
        if (Object.hasOwn(local, key)) return Object.getOwnPropertyDescriptor(local, key)
        if (
          typeof key !== 'string' ||
          request({ kind: 'proxy', action: 'own', id, key }) !== true
        ) {
          return undefined
        }

        // Enumerating keys must not read getters or allocate handles for every child.
        return {
          configurable: true,
          enumerable: true,
          get: () => Reflect.get(proxy, key),
          set: (value: unknown) => {
            Reflect.set(proxy, key, value)
          },
        }
      },

      defineProperty: () => false,
      preventExtensions: () => false,
      setPrototypeOf: () => false,
    })

    ids.set(proxy, id)
    proxies.set(id, proxy)
    remote.add(proxy)

    return proxy
  }

  const window = reference({ kind: 'ref', id: windowId, eventTarget: true, iterable: false })

  // Each worker sees one browsing context. Never walk into another frame's window.
  Object.assign(globals, {
    window,
    self: window,
    globalThis: window,
    parent: window,
    top: window,
    frames: window,
  })

  return window
}
