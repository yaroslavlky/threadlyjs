import { Node as LocalNode, DOMParser } from './detached-dom.js'
import { safeAttribute, type DetachedNode } from './detached-host.js'
import { checkCall, checkKey } from './proxy/access.js'
import {
  argumentBudget,
  depthLimit,
  documentId,
  type ProxyOperation,
  type ProxyResult,
} from './proxy/protocol.js'

// Host-only browser operations need a real node, even before it enters the live tree.
const hostMembers = new Set([
  'style',
  'classList',
  'dataset',
  'attributes',
  'setAttributeNS',
  'toggleAttribute',
  'focus',
  'blur',
  'scrollIntoView',
  'getBoundingClientRect',
  'getClientRects',
  'addEventListener',
  'removeEventListener',
])

// Only state represented by the inert tree can survive the transition to a page node.
function localWrite(node: Node, key: string, value: unknown) {
  if (key === 'textContent' || key === 'nodeValue') return true
  if (node.nodeType === 3) return key === 'data'
  if (node.nodeType !== 1) return false
  if (['innerHTML', 'id', 'className', 'title'].includes(key)) return true
  if (node.nodeName !== 'INPUT') return false
  if (key === 'type') return safeAttribute('input', key, value)
  return ['name', 'value', 'checked', 'disabled'].includes(key)
}

export function detachedDOM(
  document: object,
  request: (operation: ProxyOperation) => ProxyResult,
  bind: (wrapper: object, id: number) => object,
  references: WeakSet<object>,
) {
  let local: Document | undefined
  const wrappers = new WeakMap<Node, object>()
  const pending = new WeakMap<object, Node>()
  const live = new WeakMap<object, object>()

  function promote(wrapper: object) {
    const node = pending.get(wrapper)
    if (!node) return
    const nodes: DetachedNode[] = []
    const exposed: object[] = []

    function visit(child: Node, parent: number, depth: number) {
      if (nodes.length >= argumentBudget || depth > depthLimit) {
        throw new RangeError('Detached DOM limit exceeded')
      }
      const id = nodes.length
      const proxy = wrappers.get(child)
      if (proxy) exposed.push(proxy)
      const record = { parent, exposed: Boolean(proxy) }
      if (child.nodeType === 3) {
        nodes.push({ ...record, tag: '#text', content: child.nodeValue ?? '' })
      } else if (child.nodeType === 11) {
        nodes.push({ ...record, tag: '#fragment', content: [] })
      } else if (
        child.nodeType === 1 &&
        (child as Element).namespaceURI === 'http://www.w3.org/1999/xhtml'
      ) {
        const element = child as Element
        nodes.push({
          ...record,
          tag: element.localName,
          content: Array.from(element.attributes, (attr) => [attr.name, attr.value]),
        })
      } else {
        throw new TypeError('Unsupported detached DOM node')
      }
      for (const nested of Array.from(child.childNodes)) visit(nested, id, depth + 1)
    }

    // Promote the entire connected subtree so existing ancestors and descendants keep identity.
    const root = node.getRootNode()
    wrap(root)
    visit(root, -1, 0)
    const result = request({ kind: 'proxy', id: documentId, action: 'materialize', nodes })
    if (
      !result ||
      typeof result !== 'object' ||
      result.kind !== 'materialized' ||
      result.ids.length !== exposed.length
    ) {
      throw new TypeError('Invalid detached DOM response')
    }
    for (const [index, proxy] of exposed.entries()) {
      live.set(proxy, bind(proxy, result.ids[index]!))
      pending.delete(proxy)
    }
  }

  function result(value: unknown): unknown {
    if (value instanceof LocalNode) return wrap(value)
    if (!Array.isArray(value)) return value
    const items = value.map(result)
    return Object.assign(items, { item: (index: number) => items[index] ?? null })
  }

  function wrap(original: Node): object {
    const previous = wrappers.get(original)
    if (previous) return previous

    const wrapper: object = new Proxy(Object.create(null) as object, {
      get(_, key) {
        if (typeof key === 'string' && hostMembers.has(key)) promote(wrapper)
        const target = live.get(wrapper)
        if (target) return Reflect.get(target, key)
        const node = pending.get(wrapper)!
        if (key === 'ownerDocument') {
          return node.ownerDocument === local ? document : result(node.ownerDocument)
        }
        if (key === 'defaultView' && node.nodeType === 9) return null
        if (node.nodeName === 'INPUT' && key === 'checked') {
          return (node as Element).hasAttribute('checked')
        }
        if (node.nodeName === 'TEXTAREA' && key === 'defaultValue') return node.textContent
        if (typeof key === 'string') checkKey(key)
        const value: unknown = Reflect.get(node, key)
        if (typeof value !== 'function') return result(value)

        return (...args: unknown[]) => {
          if (typeof key === 'string') checkCall(key, args, true, false)
          const attribute =
            key === 'setAttribute' && !safeAttribute((node as Element).localName, args[0], args[1])
          if (
            attribute ||
            args.some((item) => references.has(item as object) && !pending.has(item as object))
          ) {
            promote(wrapper)
          }
          const page = live.get(wrapper)
          if (page) return Reflect.apply(Reflect.get(page, key), page, args)
          return result(
            Reflect.apply(
              value,
              node,
              args.map((item) => pending.get(item as object) ?? item),
            ),
          )
        }
      },
      set(_, key, value) {
        if (typeof key !== 'string') return false
        checkKey(key)
        const node = pending.get(wrapper)
        if (!node || !localWrite(node, key, value)) {
          promote(wrapper)
          return Reflect.set(live.get(wrapper)!, key, value)
        }
        if (node.nodeName === 'INPUT' && key === 'checked') {
          const input = node as Element
          input.toggleAttribute('checked', Boolean(value))
          return true
        }
        return Reflect.set(node, key, value)
      },
      has: (_, key) => Reflect.has(live.get(wrapper) ?? pending.get(wrapper)!, key),
      deleteProperty(_, key) {
        const target = live.get(wrapper)
        if (target) return Reflect.deleteProperty(target, key)
        if (typeof key !== 'string') return false
        checkKey(key)
        return Reflect.deleteProperty(pending.get(wrapper)!, key)
      },
      defineProperty: () => false,
      preventExtensions: () => false,
      setPrototypeOf: () => false,
    })
    pending.set(wrapper, original)
    wrappers.set(original, wrapper)
    references.add(wrapper)
    return wrapper
  }

  function create(tag: string, text: string) {
    if (tag === '#document') {
      const doc = new DOMParser().parseFromString(
        '<html><head></head><body></body></html>',
        'text/html',
      )
      if (text) doc.title = text
      return wrap(doc)
    }
    local ??= new DOMParser().parseFromString('', 'text/html')
    if (tag === '#fragment') return wrap(local.createDocumentFragment())
    if (tag === '#text') return wrap(local.createTextNode(text))
    return wrap(local.createElement(tag))
  }

  function matches(value: object, key: string) {
    const node = pending.get(value)
    return (
      node &&
      (key === 'Node' ||
        (key === 'Document' && node.nodeType === 9) ||
        (node.nodeType === 1 && (key === 'Element' || key === 'HTMLElement')))
    )
  }

  return { create, promote, matches }
}
