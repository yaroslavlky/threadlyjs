import { expect, test, vi } from 'vitest'
import { installForwarding, type ForwardName } from '../../experiments/browser/src/forward.js'

type Page = Window & {
  gtag: (...args: unknown[]) => void
  ym: (...args: unknown[]) => void
  dataLayer: unknown[]
}

test('forwards opt-in calls in order with independent snapshots', () => {
  const page = {} as Page
  const send = vi.fn()
  const stop = installForwarding(page, ['gtag', 'ym'], send)

  const payload = { count: 1 }
  page.gtag('event', 'example', payload)
  payload.count++
  page.ym(123, 'reachGoal', 'example', payload)
  payload.count++

  expect(send.mock.calls).toEqual([
    ['gtag', ['event', 'example', { count: 1 }]],
    ['ym', [123, 'reachGoal', 'example', { count: 2 }]],
  ])
  expect(page).not.toHaveProperty('dataLayer')

  const saved = page.gtag
  stop()
  stop()
  saved('event', 'stale')

  expect(send).toHaveBeenCalledTimes(2)
  expect(page).not.toHaveProperty('gtag')
  expect(page).not.toHaveProperty('ym')
})

test('keeps existing data and push results while forwarding gtag arguments as arrays', () => {
  const page = {} as Page
  const layer: unknown[] = ['before']
  page.dataLayer = layer

  const send = vi.fn()
  const stop = installForwarding(page, ['dataLayer.push'], send)

  const gtag: (...args: unknown[]) => number = function () {
    // eslint-disable-next-line prefer-rest-params -- Exercise the real gtag shim's uncloneable arguments object.
    return page.dataLayer.push(arguments)
  }

  const payload = { value: 1 }
  expect(gtag('event', 'example', payload)).toBe(2)
  expect(layer.push(payload, 'after')).toBe(4)
  payload.value++

  expect(page.dataLayer).toBe(layer)
  expect(Object.prototype.toString.call(layer[1])).toBe('[object Arguments]')
  expect(layer[2]).toBe(payload)
  expect(send.mock.calls).toEqual([
    ['dataLayer.push', [['event', 'example', { value: 1 }]]],
    ['dataLayer.push', [{ value: 1 }, 'after']],
  ])

  stop()

  expect(Object.hasOwn(layer, 'push')).toBe(false)
  expect(layer.push('normal')).toBe(5)
  expect(send).toHaveBeenCalledTimes(2)
})

test('rejects duplicate or unsupported names and rolls back partial installation', () => {
  const page = {} as Page
  const send = vi.fn()
  const existing = vi.fn()
  page.ym = existing

  expect(() => installForwarding(page, ['gtag', 'gtag'], send)).toThrow('unique')
  expect(() => installForwarding(page, ['gtag', 'open' as ForwardName], send)).toThrow(
    'Unsupported',
  )
  expect(() => installForwarding(page, ['gtag', 'dataLayer.push', 'ym'], send)).toThrow('ym')

  expect(page).toEqual({ ym: existing })
})

test('restores custom push descriptors and preserves later page replacements', () => {
  const page = {} as Page
  const layer: unknown[] = []
  const push = vi.fn(Array.prototype.push)
  Object.defineProperty(layer, 'push', { value: push, writable: true, configurable: true })
  const descriptor = Object.getOwnPropertyDescriptor(layer, 'push')
  page.dataLayer = layer

  const send = vi.fn()
  const stop = installForwarding(page, ['gtag', 'dataLayer.push'], send)
  expect(() => installForwarding(page, ['dataLayer.push'], send)).toThrow('dataLayer.push')
  expect(layer.push('event')).toBe(1)

  const replacement = vi.fn()
  page.gtag = replacement
  page.dataLayer = []
  stop()

  expect(push).toHaveBeenCalledWith('event')
  expect(Object.getOwnPropertyDescriptor(layer, 'push')).toEqual(descriptor)
  expect(page.gtag).toBe(replacement)
  expect(page.dataLayer).not.toBe(layer)
})

test('creates a temporary data layer and leaves an adopted push untouched', () => {
  const page = {} as Page
  const send = vi.fn()
  const stop = installForwarding(page, ['dataLayer.push'], send)

  const layer = page.dataLayer
  const saved = layer.push.bind(layer)
  const replacement = () => 20
  layer.push = replacement
  stop()

  expect(layer.push).toBe(replacement)
  expect(page).not.toHaveProperty('dataLayer')
  expect(saved(1)).toBe(1)
  expect(send).not.toHaveBeenCalled()
})

test('does not replace a page dataLayer with a conflicting type', () => {
  const page = { dataLayer: 'owned' } as unknown as Window

  expect(() => installForwarding(page, ['dataLayer.push'], vi.fn())).toThrow('array')
  expect(page).toHaveProperty('dataLayer', 'owned')
})
