import type { SyncRequest, Value } from './protocol.js'

const locationFields = [
  'href',
  'origin',
  'protocol',
  'host',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
] as const
const navigatorFields = ['language', 'userAgent'] as const
const viewportFields = ['innerWidth', 'innerHeight', 'devicePixelRatio'] as const
const screenFields = ['width', 'height'] as const

type StorageArea = 'localStorage' | 'sessionStorage'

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
  readonly location: Readonly<Record<(typeof locationFields)[number], string>>

  /** Read the host browser's language and user agent. */
  readonly navigator: Readonly<Record<(typeof navigatorFields)[number], string>>

  /** Read the host screen dimensions in CSS pixels. */
  readonly screen: Readonly<Record<(typeof screenFields)[number], number>>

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

type StorageOperation = { kind: 'storage'; area: StorageArea } & (
  | { action: 'length' | 'clear' }
  | { action: 'key'; index: number }
  | { action: 'getItem' | 'removeItem'; key: string }
  | { action: 'setItem'; key: string; value: string }
)

export type EnvironmentOperation =
  | { kind: 'location'; property: (typeof locationFields)[number] }
  | { kind: 'navigator'; property: (typeof navigatorFields)[number] }
  | { kind: 'viewport'; property: (typeof viewportFields)[number] }
  | { kind: 'screen'; property: (typeof screenFields)[number] }
  | { kind: 'performance'; property: 'timeOrigin' | 'navigationStart' | 'now' }
  | { kind: 'cookie'; action: 'read' }
  | { kind: 'cookie'; action: 'write'; value: string }
  | StorageOperation

function isStorageOperation(input: Record<string, unknown>) {
  if (input.area !== 'localStorage' && input.area !== 'sessionStorage') return false

  switch (input.action) {
    case 'length':
    case 'clear':
      return true
    case 'key':
      return (
        typeof input.index === 'number' &&
        Number.isInteger(input.index) &&
        input.index >= 0 &&
        input.index <= 0xffff_ffff
      )
    case 'getItem':
    case 'removeItem':
      return typeof input.key === 'string'
    case 'setItem':
      return typeof input.key === 'string' && typeof input.value === 'string'
    default:
      return false
  }
}

export function isEnvironmentOperation(input: unknown): input is EnvironmentOperation {
  if (typeof input !== 'object' || !input || Array.isArray(input)) return false

  const operation = input as Record<string, unknown>

  switch (operation.kind) {
    case 'location':
      return locationFields.some((field) => field === operation.property)
    case 'navigator':
      return navigatorFields.some((field) => field === operation.property)
    case 'viewport':
      return viewportFields.some((field) => field === operation.property)
    case 'screen':
      return screenFields.some((field) => field === operation.property)
    case 'performance':
      return (
        operation.property === 'timeOrigin' ||
        operation.property === 'navigationStart' ||
        operation.property === 'now'
      )
    case 'cookie':
      return (
        operation.action === 'read' ||
        (operation.action === 'write' && typeof operation.value === 'string')
      )
    case 'storage':
      return isStorageOperation(operation)
    default:
      return false
  }
}

function liveProperties<Key extends string, Result>(
  keys: readonly Key[],
  read: (key: Key) => Result,
): Readonly<Record<Key, Result>> {
  const properties = {} as Record<Key, Result>

  for (const key of keys) {
    Object.defineProperty(properties, key, { enumerable: true, get: () => read(key) })
  }

  return properties
}

function createStorage(request: SyncRequest, area: StorageArea): BrowserStorage {
  return {
    get length() {
      return request({ kind: 'storage', area, action: 'length' }) as number
    },

    key(index) {
      return request({ kind: 'storage', area, action: 'key', index }) as string | null
    },

    getItem(key) {
      return request({ kind: 'storage', area, action: 'getItem', key }) as string | null
    },

    setItem(key, value) {
      request({ kind: 'storage', area, action: 'setItem', key, value })
    },

    removeItem(key) {
      request({ kind: 'storage', area, action: 'removeItem', key })
    },

    clear() {
      request({ kind: 'storage', area, action: 'clear' })
    },
  }
}

function workerTimer(schedule: WindowOrWorkerGlobalScope['setTimeout']): WorkerTimer {
  return (callback, delayMs, ...args) => {
    if (typeof callback !== 'function') throw new TypeError('Expected a timer callback')

    return schedule.call(globalThis, callback, delayMs, ...args)
  }
}

export function createLocation(request: SyncRequest): BrowserEnvironment['location'] {
  return liveProperties(
    locationFields,
    (property) => request({ kind: 'location', property }) as string,
  )
}

export function createEnvironment(request: SyncRequest): BrowserEnvironment {
  const location = createLocation(request)

  return {
    get location() {
      return location
    },

    get innerWidth() {
      return request({ kind: 'viewport', property: 'innerWidth' }) as number
    },
    get innerHeight() {
      return request({ kind: 'viewport', property: 'innerHeight' }) as number
    },
    get devicePixelRatio() {
      return request({ kind: 'viewport', property: 'devicePixelRatio' }) as number
    },

    navigator: liveProperties(
      navigatorFields,
      (property) => request({ kind: 'navigator', property }) as string,
    ),
    screen: liveProperties(
      screenFields,
      (property) => request({ kind: 'screen', property }) as number,
    ),

    performance: {
      now: () => request({ kind: 'performance', property: 'now' }) as number,
      get timeOrigin() {
        return request({ kind: 'performance', property: 'timeOrigin' }) as number
      },
      timing: {
        get navigationStart() {
          return request({ kind: 'performance', property: 'navigationStart' }) as number
        },
      },
    },

    Date,
    Math,
    isFinite,
    isNaN,

    localStorage: createStorage(request, 'localStorage'),
    sessionStorage: createStorage(request, 'sessionStorage'),

    setTimeout: workerTimer(globalThis.setTimeout),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: workerTimer(globalThis.setInterval),
    clearInterval: globalThis.clearInterval.bind(globalThis),
  }
}

function executeStorage(storage: Storage, operation: StorageOperation): Value {
  switch (operation.action) {
    case 'length':
      return storage.length
    case 'key':
      return storage.key(operation.index)
    case 'getItem':
      return storage.getItem(operation.key)
    case 'setItem':
      storage.setItem(operation.key, operation.value)
      return null
    case 'removeItem':
      storage.removeItem(operation.key)
      return null
    case 'clear':
      storage.clear()
      return null
  }
}

export function executeEnvironment(
  page: Document,
  options: EnvironmentOptions,
  operation: EnvironmentOperation,
): Value {
  if (operation.kind === 'cookie') {
    if (options.cookies !== true) throw new Error('Browser cookies are disabled')
    if (operation.action === 'read') return page.cookie

    page.cookie = operation.value
    return null
  }

  const view = page.defaultView
  if (!view) throw new Error('Browser document has no window')

  switch (operation.kind) {
    case 'location':
      return view.location[operation.property]
    case 'navigator':
      return view.navigator[operation.property]
    case 'viewport':
      return view[operation.property]
    case 'screen':
      return view.screen[operation.property]
    case 'performance':
      if (operation.property === 'now') return view.performance.now()
      if (operation.property === 'timeOrigin') return view.performance.timeOrigin

      return view.performance.timing.navigationStart

    case 'storage':
      if (options.storage !== true) throw new Error('Browser storage is disabled')
      return executeStorage(view[operation.area], operation)
  }
}
