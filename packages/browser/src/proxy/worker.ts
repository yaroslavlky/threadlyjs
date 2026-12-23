import { detachedDOM } from '../detached.js'
import type { workerEvents } from '../events.js'
import type { SyncRequest } from '../protocol.js'
import { scriptNodesFor } from '../script-nodes.js'
import {
  argumentBudget,
  depthLimit,
  plain,
  documentId,
  domInterfaces,
  windowId,
  type Argument,
  type ProxyOperation,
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

function timer(schedule: Window['setTimeout']) {
  return (callback: (...args: unknown[]) => void, delayMs?: number, ...args: unknown[]) => {
    if (typeof callback !== 'function') throw new TypeError('Expected a timer callback')

    return schedule.call(globalThis, callback, delayMs, ...args)
  }
}

export function createProxyWindow(send: SyncRequest, events?: Events) {
  // Classic sessions install page-facing accessors on the worker global after setup.
  const navigator = globalThis.navigator
  const fetch = globalThis.fetch.bind(globalThis)
  const XHR = globalThis.XMLHttpRequest
  const proxies = new Map<number, object>()
  const ids = new WeakMap<object, number>()
  const stable = new Map<string, object>()
  let navigatorId: number | undefined

  // Only a dedicated session owns every reference to its registry. Event targets stay
  // pinned for queued callbacks. Finalizers never block or issue requests after disposal.
  const temporary = new Map<number, WeakRef<object>>()
  const retired: number[] = []
  let finalizer: FinalizationRegistry<number> | undefined

  if (
    events?.dedicated &&
    typeof FinalizationRegistry !== 'undefined' &&
    typeof WeakRef !== 'undefined'
  ) {
    finalizer = new FinalizationRegistry<number>((id) => {
      // The same object may have acquired a new proxy before this callback ran.
      const current = temporary.get(id)
      if (!current || current.deref()) return

      temporary.delete(id)
      retired.push(id)
    })
  }

  function request(operation: ProxyOperation) {
    while (retired.length) {
      const ids = retired.splice(0, argumentBudget)
      send({ kind: 'proxy', id: windowId, action: 'release', ids })
    }

    return send(operation)
  }

  const globals = Object.assign(Object.create(null) as Record<string, unknown>, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      fetch(input instanceof Request ? input : pageURL(input), init),
    XMLHttpRequest:
      XHR &&
      class extends XHR {
        override open(
          method: string,
          url: string | URL,
          async = true,
          username?: string | null,
          password?: string | null,
        ) {
          super.open(method, pageURL(url), async, username, password)
        }
      },
    Blob,
    File,
    FileList: globalThis.FileList,
    FileReader: globalThis.FileReader,
    FormData,
    Headers,
    Request,
    Response,
    AbortController,
    AbortSignal,
    Date,
    Math,
    isFinite,
    isNaN,
    setTimeout: timer(globalThis.setTimeout),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: timer(globalThis.setInterval),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    URL,
    URLSearchParams,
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

  function pageURL(url: string | URL) {
    return new URL(url, (window as Window).document.baseURI)
  }

  // Some browser privacy settings throw on access to indexedDB.
  Object.defineProperty(globals, 'indexedDB', {
    configurable: true,
    enumerable: true,
    get: () => globalThis.indexedDB,
  })

  // Match actual page interfaces without forwarding constructors or sharing prototypes.
  function matches(value: unknown, key: string) {
    if (!value || typeof value !== 'object') return false

    if (detached.matches(value, key)) return true
    const id = ids.get(value)
    return id !== undefined && request({ kind: 'proxy', action: 'instance', id, key }) === true
  }

  for (const key of domInterfaces) {
    globals[key] = class {
      constructor() {
        throw new TypeError('Illegal constructor')
      }

      static [Symbol.hasInstance](value: unknown) {
        return matches(value, key)
      }
    }
  }

  function Image(width?: number, height?: number) {
    if (!new.target) throw new TypeError('Image requires new')

    const image = (window as Window).document.createElement('img')
    if (width !== undefined) image.width = width
    if (height !== undefined) image.height = height
    return image
  }

  Object.defineProperty(Image, Symbol.hasInstance, {
    value: (value: unknown) => matches(value, 'HTMLImageElement'),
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

      detached.promote(value)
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

    switch (value.kind) {
      case 'rect':
        return new DOMRect(...value.rect)
      case 'rects': {
        const rects = value.rects.map((rect) => new DOMRect(...rect))
        return Object.defineProperty(rects, 'item', {
          value: (index: number) => rects[index >>> 0] ?? null,
        })
      }
      case 'detached':
        return detached.create(value.tag, value.text)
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
    const cached = proxies.get(id) ?? temporary.get(id)?.deref()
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

      const call = (...args: unknown[]) => {
        const scripts = scriptNodesFor(window)
        if (
          scripts &&
          id === documentId &&
          key === 'createElement' &&
          String(args[0]).toLowerCase() === 'script'
        ) {
          return scripts.create()
        }
        if (scripts && (key === 'appendChild' || key === 'insertBefore') && scripts.owns(args[0])) {
          return scripts.insert(args[0], proxy)
        }

        return decode(
          request({
            kind: 'proxy',
            action: 'call',
            // A detached method must keep its receiver alive.
            id: ids.get(proxy)!,
            key,
            args: encode(args) as Argument[],
          }),
        )
      }

      methods.set(key, call)
      return call
    }

    const proxy: object = new Proxy(Object.create(null) as object, {
      get(_, key) {
        if (key === Symbol.iterator && iterable) return Array.prototype.values
        if (key === Symbol.toPrimitive) return () => method('toString')()
        if (typeof key !== 'string' || key === 'then') return undefined
        if (id === windowId && key === 'postMessage') return undefined
        if (id === documentId && (key === 'currentScript' || key === 'defaultView')) {
          const scripts = scriptNodesFor(window)
          if (scripts) return key === 'currentScript' ? scripts.currentScript : globalThis
        }

        // High-entropy hints return a Promise. Only offer the worker's own implementation.
        if (id === navigatorId && key === 'userAgentData') {
          return Reflect.get(navigator, key)
        }

        if (id === windowId && stable.has(key)) return stable.get(key)
        if (Object.hasOwn(local, key)) return local[key]
        if (methods.has(key)) return methods.get(key)

        const value = request({ kind: 'proxy', action: 'get', id, key })
        if (value && typeof value === 'object' && 'kind' in value && value.kind === 'method') {
          if (id === windowId && key === 'Image') {
            globals.Image = Image
            return Image
          }

          // Keep callbacks and iterators in this worker. Indexed reads go through the same registry.
          if (iterable && ['forEach', 'keys', 'values', 'entries'].includes(key)) {
            const iterate = Reflect.get(Array.prototype, key)
            methods.set(key, iterate)
            return iterate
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
        if (id === navigatorId && key === 'userAgentData') return key in navigator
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
    remote.add(proxy)

    if (finalizer && !eventTarget) {
      temporary.set(id, new WeakRef(proxy))
      finalizer.register(proxy, id)
    } else {
      proxies.set(id, proxy)
    }

    return proxy
  }

  const document = reference({ kind: 'ref', id: documentId, eventTarget: true, iterable: false })
  const detached = detachedDOM(
    document,
    request,
    (wrapper, id) => {
      const target = reference({ kind: 'ref', id, eventTarget: true, iterable: false })
      ids.set(wrapper, id)
      proxies.set(id, wrapper)
      return target
    },
    remote,
  )

  if (events) {
    Object.assign(
      globals,
      events.observers(
        {
          get(node: object) {
            detached.promote(node)
            return ids.get(node)
          },
        },
        decode,
      ),
    )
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
