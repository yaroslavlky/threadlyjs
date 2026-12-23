import { expect, test, vi } from 'vitest'
import type { EnvironmentOptions } from '../../packages/browser/src/environment.js'
import { isOperation } from '../../packages/browser/src/protocol.js'
import { createProxyRegistry } from '../../packages/browser/src/proxy/host.js'
import { createProxyWindow } from '../../packages/browser/src/proxy/worker.js'
import type { TaskDom } from '../../packages/browser/src/bridge.js'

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
    navigator: { language: 'en', userAgent: 'Threadly', onLine: false },
    screen: { width: 800, height: 600 },
    innerWidth: 700,
    innerHeight: 500,
    devicePixelRatio: 2,
    performance: { now: () => 10, timeOrigin: 100.5, timing: { navigationStart: 100 } },
    localStorage: storageArea(),
    sessionStorage: storageArea(),
  }

  const page = { defaultView: view, cookie: 'a=1' } as unknown as Document
  Object.assign(view, { document: page })

  const registry = createProxyRegistry(page, { allowWrites: false, ...options }, 32)
  const browser = createProxyWindow((operation) => {
    if (operation.kind !== 'proxy') throw new Error('Invalid environment operation')

    return registry.execute(operation)
  }) as TaskDom

  return { view, page, browser }
}

test('environment properties read the page on each access and do not expose navigation', () => {
  const { view, browser } = environment()

  expect(browser.location.href).toBe(view.location.href)
  expect(browser.location.pathname).toBe('/path')
  expect(browser.location.search).toBe('?q=1')
  expect(browser.location.origin).toBe('https://example.test:8443')
  expect(() => Reflect.set(browser, 'location', '/other')).toThrow()
  expect(() => Reflect.set(browser.location, 'pathname', '/other')).toThrow()
  expect(browser.navigator.userAgent).toBe(view.navigator.userAgent)
  expect(browser.navigator.onLine).toBe(false)
  view.navigator.onLine = true
  expect(browser.navigator.onLine).toBe(true)
  expect(() => Reflect.get(browser.navigator, 'onload')).toThrow()
  expect(() => Reflect.get(browser.document, 'onLine')).toThrow()
  expect(browser.screen.height).toBe(view.screen.height)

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

test('the proxy reads the page clock and keeps built-ins local', () => {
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
  expect(() => browser.document.cookie).toThrow('Browser cookies are disabled')
  expect(() => {
    browser.document.cookie = 'a=2'
  }).toThrow('Browser cookies are disabled')
  expect(page.cookie).toBe('a=1')

  const grants = { cookies: true }
  const allowed = environment(grants)
  allowed.browser.document.cookie = 'a=3'

  expect(allowed.browser.document.cookie).toBe('a=3')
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

test('legacy environment frames cannot bypass proxy validation', () => {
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
    expect(isOperation(operation)).toBe(false)
  }
})
