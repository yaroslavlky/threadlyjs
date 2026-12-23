import type { BrowserEnvironment } from './environment.js'
import type { BrowserEvents } from './events.js'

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
export interface DomDocument extends BrowserEvents {
  /** Resolve relative URLs against the page's current base element or URL. */
  readonly baseURI: string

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

  /** Read the live collection of script elements in document order. */
  readonly scripts: ArrayLike<BrowserElement>

  /** Find the first element with this exact ID, without CSS escaping. */
  getElementById(elementId: string): BrowserElement | null

  /** Resolve the first matching element, preserving identity across calls. */
  querySelector(selector: string): BrowserElement | null
}

/** The document of a dedicated browser session. @experimental */
export interface BrowserDocument extends DomDocument {
  /** Active classic script during evaluation. Modules have no current script. */
  readonly currentScript: (BrowserElement & { readonly src: string }) | null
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
