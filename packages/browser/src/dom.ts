import { createEnvironment, type BrowserEnvironment } from './environment.js'
import type { BrowserEvents } from './events.js'
import type { DomOperation, SyncRequest, Value } from './protocol.js'

/** A live reference to a page element, valid for one worker session. @experimental */
export interface BrowserElement {
  /** The element's current DOM tag name. */
  readonly tagName: string

  /** Read an attribute on the original node, returning null when absent. */
  getAttribute(name: string): string | null

  /** Assigning replaces the node's children. Writes require host opt-in. */
  textContent: string
}

/** Synchronous subset of the host document available to a worker. @experimental */
export interface BrowserDocument extends BrowserEvents {
  /** Access script-visible cookies only when the page grants cookie access. */
  cookie: string

  /** Read the live document title. */
  readonly title: string

  /** Access the current root element, or null if the document has no root. */
  readonly documentElement: BrowserElement | null

  /** Resolve the first matching element, preserving identity across calls. */
  querySelector(selector: string): BrowserElement | null
}

/** Worker-local view of selected page APIs. @experimental */
export interface BrowserWindow extends BrowserEnvironment, BrowserEvents {
  /** Worker-owned queue, separate from the page's data layer. */
  dataLayer: unknown[]

  /** Optional worker-side Google tag callback. */
  gtag?: (...args: unknown[]) => void

  /** Optional worker-side Metrica callback. */
  ym?: (...args: unknown[]) => void

  /** The document belonging to the page that started this session. */
  readonly document: BrowserDocument
}

export function createWindow(
  request: SyncRequest,
  events: { window: BrowserEvents; document: BrowserEvents },
): BrowserWindow {
  const elements = new Map<number, BrowserElement>()

  function reference(id: number | null): BrowserElement | null {
    if (id === null) return null

    const cached = elements.get(id)
    if (cached) return cached

    const element: BrowserElement = {
      get tagName() {
        return request({ kind: 'get', property: 'tagName', id }) as string
      },

      getAttribute(name) {
        return request({ kind: 'call', method: 'getAttribute', id, name }) as string | null
      },

      get textContent() {
        return request({ kind: 'get', property: 'textContent', id }) as string
      },
      set textContent(value) {
        request({ kind: 'set', property: 'textContent', id, value })
      },
    }

    elements.set(id, element)
    return element
  }

  const document: BrowserDocument = {
    ...events.document,

    get cookie() {
      return request({ kind: 'cookie', action: 'read' }) as string
    },
    set cookie(value) {
      request({ kind: 'cookie', action: 'write', value })
    },

    get title() {
      return request({ kind: 'get', property: 'title' }) as string
    },

    get documentElement() {
      return reference(request({ kind: 'get', property: 'documentElement' }) as number | null)
    },

    querySelector(selector) {
      return reference(
        request({ kind: 'call', method: 'querySelector', selector }) as number | null,
      )
    },
  }

  return { ...createEnvironment(request), ...events.window, document, dataLayer: [] }
}

export function createRegistry(page: Document, allowWrites: boolean, maxElements: number) {
  const ids = new WeakMap<Element, number>()
  const elements: Element[] = []

  function retain(node: Element | null): number | null {
    if (!node) return null

    const existing = ids.get(node)
    if (existing !== undefined) return existing

    if (elements.length >= maxElements) throw new RangeError('Browser element limit exceeded')

    const id = elements.length
    elements.push(node)
    ids.set(node, id)
    return id
  }

  function lookup(id: number): Element {
    const node = elements[id]
    if (!node) throw new RangeError('Unknown browser element')

    return node
  }

  function execute(operation: DomOperation): Value {
    if (operation.kind === 'call') {
      if (operation.method === 'querySelector') {
        return retain(page.querySelector(operation.selector))
      }

      return lookup(operation.id).getAttribute(operation.name)
    }

    if (operation.property === 'title') return page.title
    if (operation.property === 'documentElement') return retain(page.documentElement)

    const node = lookup(operation.id)
    if (operation.kind === 'get') return node[operation.property]

    if (!allowWrites) throw new Error('Browser writes are disabled')
    node.textContent = operation.value
    return null
  }

  return {
    execute,
    clear: () => {
      elements.length = 0
    },
  }
}
