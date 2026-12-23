type WorkerTimer = <Args extends unknown[]>(
  callback: (...args: Args) => void,
  delayMs?: number,
  ...args: Args
) => number

/** Permissions for access to private page state. Both default to false. @experimental */
export interface EnvironmentOptions {
  /** Permit reading, changing and clearing both page storage areas. */
  storage?: boolean

  /** Permit reading and writing the page's script-visible cookies. */
  cookies?: boolean
}

/** Live, synchronous subset of a page storage area. @experimental */
export interface BrowserStorage {
  /** Current number of stored keys. */
  readonly length: number

  /** Return the key at a zero-based index or null if absent. */
  key(index: number): string | null

  /** Return the stored string or null if absent. */
  getItem(key: string): string | null

  /** Store a string. Browser quota and access errors propagate to the caller. */
  setItem(key: string, value: string): void

  /** Remove a key if present. */
  removeItem(key: string): void

  /** Remove every key in the selected page storage area. */
  clear(): void
}

/** Live page properties and worker-local timers. @experimental */
export interface BrowserEnvironment {
  /** Read the page URL, including its query and fragment, without navigation methods. */
  readonly location: {
    readonly href: string
    readonly origin: string
    readonly protocol: string
    readonly host: string
    readonly hostname: string
    readonly port: string
    readonly pathname: string
    readonly search: string
    readonly hash: string
  }

  /** Read the host browser's language, user agent and connectivity hint. */
  readonly navigator: Readonly<{ language: string; userAgent: string; onLine: boolean }>

  /** Worker fetch. Relative strings use the page base URL. Requests retain their URL. */
  readonly fetch: typeof fetch

  /** Worker XMLHttpRequest. Relative URLs passed to open use the page base URL. */
  readonly XMLHttpRequest: typeof XMLHttpRequest

  /** The worker's own IndexedDB factory, subject to browser storage restrictions. */
  readonly indexedDB: IDBFactory

  /** Worker-local binary data constructor. */
  readonly Blob: typeof Blob

  /** Worker-local file constructor. */
  readonly File: typeof File

  /** Worker-local file list interface. */
  readonly FileList: typeof FileList

  /** Read file data in the worker. */
  readonly FileReader: typeof FileReader

  /** Construct multipart data in the worker. */
  readonly FormData: typeof FormData

  /** Construct headers in the worker. */
  readonly Headers: typeof Headers

  /** Native worker constructor. Relative URLs use the worker base URL. */
  readonly Request: typeof Request

  /** Construct a response in the worker. */
  readonly Response: typeof Response

  /** Cancel worker requests from worker code. */
  readonly AbortController: typeof AbortController

  /** The worker's native abort signal interface. */
  readonly AbortSignal: typeof AbortSignal

  /** Read the host screen dimensions in CSS pixels. */
  readonly screen: Readonly<Record<'width' | 'height', number>>

  /** Page viewport width in CSS pixels. */
  readonly innerWidth: number

  /** Page viewport height in CSS pixels. */
  readonly innerHeight: number

  /** Ratio of device pixels to CSS pixels on the page. */
  readonly devicePixelRatio: number

  /** Read the page clock, which has a different time origin from the worker. */
  readonly performance: {
    /** Milliseconds elapsed since the page time origin. */
    now(): number
    /** Milliseconds since the Unix epoch at the page time origin. */
    readonly timeOrigin: number
    /** Legacy navigation start timestamp in epoch milliseconds. */
    readonly timing: { readonly navigationStart: number }
  }

  /** Worker-local date constructor. */
  readonly Date: DateConstructor

  /** Worker-local math functions and constants. */
  readonly Math: Math

  /** Test finiteness using the global function's numeric coercion. */
  readonly isFinite: typeof isFinite

  /** Test for NaN using the global function's numeric coercion. */
  readonly isNaN: typeof isNaN

  /** Operations on the page's local storage require the storage permission. */
  readonly localStorage: BrowserStorage

  /** Operations on this tab's session storage require the storage permission. */
  readonly sessionStorage: BrowserStorage

  /** Schedule a function once in the worker after a delay in milliseconds (default zero). */
  readonly setTimeout: WorkerTimer

  /** Cancel a pending worker timeout. */
  clearTimeout(id?: number): void

  /** Repeat a function in the worker at an interval in milliseconds (default zero). */
  readonly setInterval: WorkerTimer

  /** Cancel a repeating worker timer. */
  clearInterval(id?: number): void
}
