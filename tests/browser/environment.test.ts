import { expect, test, vi } from 'vitest'
import {
  createEnvironment,
  executeEnvironment,
  isEnvironmentOperation,
  type EnvironmentOptions,
} from '../../packages/browser/src/environment.js'

function storageArea() {
  const values = new Map<string, string>()

  return {
    get length() {
      return values.size
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  }
}

function environment(options: EnvironmentOptions = {}) {
  const view = {
    location: new URL('https://example.test:8443/path?q=1#first'),
    navigator: { language: 'en', userAgent: 'Threadly' },
    screen: { width: 800, height: 600 },
    innerWidth: 700,
    innerHeight: 500,
    devicePixelRatio: 2,
    performance: { now: () => 10, timeOrigin: 100.5, timing: { navigationStart: 100 } },
    localStorage: storageArea(),
    sessionStorage: storageArea(),
  }

  const page = { defaultView: view, cookie: 'a=1' } as unknown as Document
  const browser = createEnvironment((operation) => {
    if (!isEnvironmentOperation(operation)) throw new Error('Invalid environment operation')

    return executeEnvironment(page, options, operation)
  })

  return { view, page, browser }
}

test('environment properties read the page on each access and do not expose navigation', () => {
  const { view, browser } = environment()

  expect({ ...browser.location }).toEqual({
    href: 'https://example.test:8443/path?q=1#first',
    origin: 'https://example.test:8443',
    protocol: 'https:',
    host: 'example.test:8443',
    hostname: 'example.test',
    port: '8443',
    pathname: '/path',
    search: '?q=1',
    hash: '#first',
  })
  expect(browser.location).not.toHaveProperty('assign')
  expect(Reflect.set(browser, 'location', '/other')).toBe(false)
  expect(Reflect.set(browser.location, 'pathname', '/other')).toBe(false)
  expect({ ...browser.navigator }).toEqual(view.navigator)
  expect({ ...browser.screen }).toEqual(view.screen)

  expect(browser.innerWidth).toBe(700)
  expect(browser.innerHeight).toBe(500)
  expect(browser.devicePixelRatio).toBe(2)

  view.innerWidth = 900
  view.location.hash = 'next'
  view.navigator.language = 'ru'
  view.screen.width = 1200

  expect(browser.innerWidth).toBe(900)
  expect(browser.location.hash).toBe('#next')
  expect(browser.navigator.language).toBe('ru')
  expect(browser.screen.width).toBe(1200)
})

test('the facade reads the page clock and keeps built-ins local', () => {
  const { browser, view } = environment()

  expect(browser.performance.timeOrigin).toBe(100.5)
  expect(browser.performance.timing.navigationStart).toBe(100)
  expect(browser.performance.now()).toBe(10)

  view.performance.now = () => 20

  expect(browser.performance.now()).toBe(20)
  expect(browser.Date).toBe(Date)
  expect(browser.Math).toBe(Math)
  expect(browser.isFinite).toBe(isFinite)
  expect(browser.isNaN).toBe(isNaN)
})

test('worker timers forward callback arguments and support cancellation without page access', () => {
  vi.useFakeTimers()

  try {
    const { browser } = environment()
    const { setTimeout, clearTimeout, setInterval, clearInterval } = browser
    const calls: string[] = []
    const record = (label: string, value: number) => calls.push(label + value)

    const cancelled = setTimeout(record, 5, 'cancelled', 0)
    clearTimeout(cancelled)

    const interval = setInterval(record, 10, 'tick', 1)
    browser.setTimeout(record, 15, 'once', 2)

    vi.advanceTimersByTime(20)
    clearInterval(interval)
    vi.advanceTimersByTime(20)

    expect(calls).toEqual(['tick1', 'once2', 'tick1'])
  } finally {
    vi.useRealTimers()
  }
})

test('worker timers reject code strings', () => {
  const { browser } = environment()

  // @ts-expect-error Only functions are valid timer callbacks.
  expect(() => browser.setTimeout('run()')).toThrow('Expected a timer callback')
  // @ts-expect-error Only functions are valid timer callbacks.
  expect(() => browser.setInterval('run()')).toThrow('Expected a timer callback')
})

test('storage access and cookies require independent grants before invoking browser APIs', () => {
  const { browser, page, view } = environment()

  Object.defineProperty(view, 'localStorage', {
    get() {
      throw new Error('Unexpected storage access')
    },
  })

  expect(() => browser.localStorage.length).toThrow('Browser storage is disabled')
  expect(() => browser.sessionStorage.clear()).toThrow('Browser storage is disabled')
  expect(() =>
    executeEnvironment(page, { storage: true }, { kind: 'cookie', action: 'read' }),
  ).toThrow('Browser cookies are disabled')
  expect(() =>
    executeEnvironment(page, {}, { kind: 'cookie', action: 'write', value: 'a=2' }),
  ).toThrow('Browser cookies are disabled')
  expect(page.cookie).toBe('a=1')

  const grants = { cookies: true }
  executeEnvironment(page, grants, { kind: 'cookie', action: 'write', value: 'a=3' })

  expect(executeEnvironment(page, grants, { kind: 'cookie', action: 'read' })).toBe('a=3')
  expect(() => environment(grants).browser.localStorage.getItem('k')).toThrow(
    'Browser storage is disabled',
  )
})

test('storage methods keep the local and session areas distinct and read live values', () => {
  const { view, browser } = environment({ storage: true })
  const { localStorage, sessionStorage } = browser

  localStorage.setItem('key', 'local')
  sessionStorage.setItem('key', 'session')

  expect(localStorage.key(0)).toBe('key')
  expect(localStorage.key(1)).toBeNull()
  expect(localStorage.getItem('key')).toBe('local')
  expect(sessionStorage.getItem('key')).toBe('session')

  view.localStorage.setItem('key', '')
  expect(localStorage.getItem('key')).toBe('')

  localStorage.removeItem('key')
  expect(localStorage.getItem('key')).toBeNull()
  expect(sessionStorage.length).toBe(1)

  sessionStorage.clear()
  expect(view.sessionStorage.length).toBe(0)
})

test('host errors from browser storage reach the caller', () => {
  const { browser, view } = environment({ storage: true })
  const error = new DOMException('Storage quota exceeded', 'QuotaExceededError')

  view.localStorage.setItem = () => {
    throw error
  }

  expect(() => browser.localStorage.setItem('key', 'too large')).toThrow(error)
  expect(browser.localStorage.getItem('key')).toBeNull()
})

test('the environment protocol rejects unsupported fields, storage areas and malformed actions', () => {
  for (const operation of [
    null,
    [],
    {},
    { kind: 'location', property: 'replace' },
    { kind: 'screen', property: 'constructor' },
    { kind: 'performance', property: 'getEntries' },
    { kind: 'viewport', property: 'opener' },
    { kind: 'navigator', property: 'credentials' },
    { kind: 'cookie', action: 'write', value: 1 },
    { kind: 'cookie', action: 'clear' },
    { kind: 'storage', area: '__proto__', action: 'clear' },
    { kind: 'storage', area: 'localStorage', action: 'setItem', key: 'key' },
    { kind: 'storage', area: 'sessionStorage', action: 'getItem', key: 0 },
    { kind: 'storage', area: 'localStorage', action: 'key', index: 0.5 },
    { kind: 'storage', area: 'localStorage', action: 'key', index: -1 },
    { kind: 'storage', area: 'sessionStorage', action: 'key', index: 2 ** 32 },
    { kind: 'storage', area: 'localStorage', action: 'toString' },
  ]) {
    expect(isEnvironmentOperation(operation)).toBe(false)
  }
})
