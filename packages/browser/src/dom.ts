import { createEnvironment, createLocation, type BrowserEnvironment } from './environment.js'
import type { BrowserEvents } from './events.js'
import { replyCapacity, type DomOperation, type SyncRequest, type Value } from './protocol.js'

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
export interface DomDocument {
  /** Access script-visible cookies only when the page grants cookie access. */
  cookie: string

  /** Read the live document title. Assigning requires the write permission. */
  title: string

  /** The same read-only page location as window.location. */
  readonly location: BrowserEnvironment['location']

  /** Read the page's current URL, including its query and fragment. */
  readonly URL: string

  /** Read the page's current loading state. */
  readonly readyState: 'loading' | 'interactive' | 'complete'

  /** Read the page's current visibility state. */
  readonly visibilityState: 'visible' | 'hidden'

  /** Whether the page is currently hidden. */
  readonly hidden: boolean

  /** Access the current root element, or null if the document has no root. */
  readonly documentElement: BrowserElement | null

  /** Access the current head element, or null if absent. */
  readonly head: BrowserElement | null

  /** Access the current body or frameset element, or null if absent. */
  readonly body: BrowserElement | null

  /** Read a fresh, frozen snapshot of the page's script elements in document order. */
  readonly scripts: readonly BrowserElement[]

  /** Find the first element with this exact ID, without CSS escaping. */
  getElementById(elementId: string): BrowserElement | null

  /** Resolve the first matching element, preserving identity across calls. */
  querySelector(selector: string): BrowserElement | null
}

/** The document of a dedicated session also supports passive event subscriptions. @experimental */
export interface BrowserDocument extends DomDocument, BrowserEvents {}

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
  const environment = createEnvironment(request)
  const document = Object.assign(createDocument(request, environment.location), events.document)

  return Object.assign(environment, events.window, { document, dataLayer: [] })
}

export function createDocument(
  request: SyncRequest,
  location = createLocation(request),
): DomDocument {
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

  return {
    get location() {
      return location
    },

    get cookie() {
      return request({ kind: 'cookie', action: 'read' }) as string
    },
    set cookie(value) {
      request({ kind: 'cookie', action: 'write', value })
    },

    get title() {
      return request({ kind: 'get', property: 'title' }) as string
    },
    set title(value) {
      request({ kind: 'set', property: 'title', value })
    },

    get URL() {
      return request({ kind: 'get', property: 'URL' }) as string
    },

    get readyState() {
      return request({ kind: 'get', property: 'readyState' }) as DomDocument['readyState']
    },

    get visibilityState() {
      return request({ kind: 'get', property: 'visibilityState' }) as DomDocument['visibilityState']
    },

    get hidden() {
      return this.visibilityState === 'hidden'
    },

    get documentElement() {
      return reference(request({ kind: 'get', property: 'documentElement' }) as number | null)
    },

    get head() {
      return reference(request({ kind: 'get', property: 'head' }) as number | null)
    },

    get body() {
      return reference(request({ kind: 'get', property: 'body' }) as number | null)
    },

    get scripts() {
      const ids = request({ kind: 'get', property: 'scripts' }) as number[]
      return Object.freeze(ids.map((id) => reference(id)!))
    },

    getElementById(elementId) {
      return reference(
        request({ kind: 'call', method: 'getElementById', elementId }) as number | null,
      )
    },

    querySelector(selector) {
      return reference(
        request({ kind: 'call', method: 'querySelector', selector }) as number | null,
      )
    },
  }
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

  function retainScripts(): number[] {
    const scripts = page.scripts
    if (scripts.length > maxElements) throw new RangeError('Browser element limit exceeded')

    // Stage new handles so a failed collection read consumes no registry slots.
    const pending = new Map<Element, number>()
    const handles = Array.from(scripts, (node) => {
      const existing = ids.get(node) ?? pending.get(node)
      if (existing !== undefined) return existing

      const id = elements.length + pending.size
      if (id >= maxElements) throw new RangeError('Browser element limit exceeded')

      pending.set(node, id)
      return id
    })

    // Numeric handles and their JSON envelope contain only ASCII bytes.
    if (JSON.stringify({ value: handles }).length > replyCapacity) {
      throw new RangeError('Browser response exceeds 64 KiB')
    }

    for (const [node, id] of pending) {
      elements.push(node)
      ids.set(node, id)
    }

    return handles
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

      if (operation.method === 'getElementById') {
        return retain(page.getElementById(operation.elementId))
      }

      return lookup(operation.id).getAttribute(operation.name)
    }

    if (operation.kind === 'set') {
      if (!allowWrites) throw new Error('Browser writes are disabled')

      if (operation.property === 'title') page.title = operation.value
      else lookup(operation.id).textContent = operation.value

      return null
    }

    switch (operation.property) {
      case 'title':
      case 'URL':
      case 'readyState':
      case 'visibilityState':
        return page[operation.property]
      case 'scripts':
        return retainScripts()
      case 'documentElement':
      case 'head':
      case 'body':
        return retain(page[operation.property])
    }

    return lookup(operation.id)[operation.property]
  }

  return {
    execute,
    clear: () => {
      elements.length = 0
    },
  }
}
