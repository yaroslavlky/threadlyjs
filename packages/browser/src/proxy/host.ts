import { detachedTag, materialize, validTree } from '../detached-host.js'
import type { EnvironmentOptions } from '../environment.js'
import { checkCall, checkKey, checkWrite, visibleWindowKey } from './access.js'
import {
  documentId,
  domInterfaces,
  windowId,
  type Argument,
  type ProxyOperation,
  type ProxyResult,
  type Rect,
} from './protocol.js'

type Permissions = EnvironmentOptions & { allowWrites: boolean }

function snapshot({ x, y, width, height }: DOMRect): Rect {
  return [x, y, width, height]
}

export function createProxyRegistry(
  page: Document,
  permissions: Permissions,
  limit: number,
  dedicated = false,
) {
  const view = page.defaultView
  if (!view) throw new Error('Browser document has no window')

  const ids = new WeakMap<object, number>([
    [view, windowId],
    [page, documentId],
  ])
  const objects = new Map<number, object>([
    [windowId, view],
    [documentId, page],
  ])

  // Never reuse an ID. A late release cannot invalidate a replacement.
  let nextId = documentId + 1
  const stores = new WeakSet<object>()

  function lookup(id: number) {
    const target = objects.get(id)
    if (!target) throw new RangeError('Unknown browser object')

    return target
  }

  function resolveTarget(id: number) {
    const target = lookup(id)
    if (!(target instanceof EventTarget)) throw new TypeError('Expected a browser event target')

    return target
  }

  function register(value: object) {
    let id = ids.get(value)
    if (id === undefined) {
      if (objects.size - 2 >= limit) throw new RangeError('Browser object limit exceeded')

      id = nextId++
      objects.set(id, value)
      ids.set(value, id)
    }

    return id
  }

  function encode(value: unknown): ProxyResult {
    if (value === undefined) return { kind: 'undefined' }
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return { kind: 'number', value: '-0' }
      return Number.isFinite(value) ? value : { kind: 'number', value: String(value) }
    }

    if (typeof value !== 'object') throw new TypeError('Unsupported browser result')
    if (typeof Storage !== 'undefined' && value instanceof Storage && !permissions.storage) {
      throw new Error('Browser storage is disabled')
    }

    if (typeof Window !== 'undefined' && value instanceof Window && value !== view) {
      throw new TypeError('Cross-window references are unsupported')
    }

    if (value instanceof Promise) {
      // The worker is synchronously waiting and cannot adopt a page promise.
      void value.catch(() => {})
      throw new TypeError('Asynchronous browser methods are unsupported')
    }

    return {
      kind: 'ref',
      id: register(value),
      eventTarget: value instanceof EventTarget,
      iterable: Symbol.iterator in value && 'length' in value,
    }
  }

  function decode(value: Argument): unknown {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(decode)
    if (value.kind === 'ref') return lookup(value.id)

    return Object.fromEntries(
      Object.entries(value.fields).map(([key, item]) => [key, decode(item)]),
    )
  }

  function execute(operation: ProxyOperation): ProxyResult {
    const target = lookup(operation.id)

    if (operation.action === 'release') {
      // An explicit grant can have multiple independent workers holding the same ID.
      if (!dedicated) throw new TypeError('Cannot release shared browser references')

      for (const id of operation.ids) {
        const value = objects.get(id)
        if (!value || id <= documentId || value instanceof EventTarget) continue

        objects.delete(id)
        ids.delete(value)
      }

      return null
    }

    if (operation.action === 'materialize') {
      if (target !== page || !permissions.allowWrites) {
        throw new Error('Browser writes are disabled')
      }
      if (!validTree(operation.nodes)) throw new TypeError('Unsupported detached DOM content')
      const count = operation.nodes.filter((node) => node.exposed).length
      if (objects.size - 2 + count > limit) throw new RangeError('Browser object limit exceeded')

      const nodes = materialize(page, operation.nodes)
      return { kind: 'materialized', ids: nodes.map(register) }
    }

    if (operation.action === 'keys') {
      const keys = Object.keys(target)
      if (!view || target !== view) return { kind: 'keys', keys }

      return { kind: 'keys', keys: keys.filter((key) => visibleWindowKey(view, key)) }
    }

    const { key } = operation
    if (key !== 'onLine' || target !== view?.navigator || operation.action === 'call') {
      checkKey(key)
    }

    if (operation.action === 'instance') {
      if (!view || !domInterfaces.includes(key)) throw new TypeError('Unknown DOM interface')

      const type: unknown = Reflect.get(view, key)
      return typeof type === 'function' && target instanceof type
    }

    // Only expose the Image constructor when its underlying element can be created.
    if (target === view && key === 'Image') {
      if (operation.action === 'get') {
        return permissions.allowWrites ? { kind: 'method' } : { kind: 'undefined' }
      }

      if (operation.action === 'has' || operation.action === 'own') return permissions.allowWrites
    }

    if (view && target === view && !visibleWindowKey(view, key)) {
      if (operation.action === 'get') return { kind: 'undefined' }
      if (operation.action === 'has' || operation.action === 'own') return false
      throw new TypeError('Unsupported page global')
    }

    if (operation.action === 'own') return Object.hasOwn(target, key)
    const store = target === view && (key === 'localStorage' || key === 'sessionStorage')
    if (store && !permissions.storage) throw new Error('Browser storage is disabled')
    if (key === 'cookie' && !permissions.cookies) throw new Error('Browser cookies are disabled')

    if (operation.action === 'has') return Reflect.has(target, key)
    if (operation.action === 'get') {
      // document.all's legacy falsy behaviour cannot survive a round trip through a Proxy.
      if (target === page && key === 'all') return { kind: 'undefined' }
      const value: unknown = Reflect.get(target, key)
      if (typeof value === 'function') return { kind: 'method' }
      if (store && typeof value === 'object' && value) stores.add(value)

      return encode(value)
    }

    if (
      target === view?.location ||
      (typeof History !== 'undefined' && target instanceof History) ||
      (view && target === Reflect.get(view, 'navigation')) ||
      (typeof Location !== 'undefined' && target instanceof Location)
    ) {
      if (operation.action !== 'call' || key !== 'toString') {
        throw new TypeError('Browser navigation is disabled')
      }
    }

    const writes = permissions.allowWrites || stores.has(target)
    if (operation.action === 'call') {
      const args = operation.args.map(decode)
      checkCall(key, args, writes, target === view)

      const method: unknown = Reflect.get(target, key)
      if (typeof method !== 'function') throw new TypeError('Expected a browser method')

      // A page override owns its behavior, including exceptions and side effects.
      if (target === page && !Object.hasOwn(page, key)) {
        const tag = detachedTag(key, args)
        if (tag) return { kind: 'detached', tag, text: tag === '#text' ? String(args[0]) : '' }
      }

      if (key === 'createHTMLDocument' && target === page.implementation) {
        return { kind: 'detached', tag: '#document', text: String(args[0] ?? '') }
      }

      const result: unknown = Reflect.apply(method, target, args)

      // Layout queries return snapshots. Do not retain a new object for each measurement.
      if (key === 'getBoundingClientRect' && result instanceof DOMRect) {
        return { kind: 'rect', rect: snapshot(result) }
      }

      if (key === 'getClientRects' && result instanceof DOMRectList) {
        return { kind: 'rects', rects: Array.from(result, snapshot) }
      }

      return encode(result)
    }

    checkWrite(key, writes || (target === page && key === 'cookie'))
    if (target === view) throw new TypeError('Cannot write page globals')
    if (operation.action === 'delete') return Reflect.deleteProperty(target, key)

    return Reflect.set(target, key, decode(operation.value))
  }

  return {
    execute,
    resolveTarget,
    encodeTarget: (target: Node) => encode(target),
    clear() {
      objects.clear()
    },
  }
}
