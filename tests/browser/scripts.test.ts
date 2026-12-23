import { expect, test, vi } from 'vitest'
import type { BrowserWindow } from '../../packages/browser/src/dom.js'
import { forwardCall, loadScripts, scriptPlan } from '../../packages/browser/src/scripts.js'

const page = new URL('http://localhost:5173/')

test('script URLs retain order and are snapshotted before startup', () => {
  const local = new URL('/tag.js', page)
  const remote = new URL('https://cdn.example.com/tag.js?id=1')

  const urls = scriptPlan({ scripts: [local, remote] }, page)
  local.pathname = '/other.js'

  expect(urls.scripts).toEqual(['http://localhost:5173/tag.js', remote.href])
})

test('script configuration rejects unsafe, ambiguous or duplicate inputs', () => {
  for (const source of [
    'http://localhost:5174/tag.js',
    'https://user:password@cdn.example.com/tag.js',
    'data:text/javascript,0',
    'javascript:void(0)',
    'file:///tag.js',
    'blob:https://example.com/id',
  ]) {
    expect(() => scriptPlan({ scripts: [new URL(source)] }, page)).toThrow(TypeError)
  }

  const duplicates = [new URL('/a/../tag.js', page), new URL('/tag.js', page)]

  expect(() => scriptPlan({ scripts: duplicates }, page)).toThrow('Duplicate')
  expect(() => scriptPlan({ scripts: ['./tag.js' as unknown as URL] }, page)).toThrow(TypeError)
})

test('classic workers accept mixed scripts and require unambiguous dependency grants', () => {
  const local = new URL('/tag.js', page)
  const module = new URL('/tag.mjs', page)
  const dependency = new URL('/extra.js', page)
  const plan = scriptPlan(
    {
      type: 'classic',
      scripts: [local, { src: module, type: 'module' }],
      dependencies: [dependency],
    },
    page,
  )

  expect(plan.scripts).toEqual([
    { src: local.href, type: 'classic' },
    { src: module.href, type: 'module' },
  ])
  expect(plan).toMatchObject({ type: 'classic', dependencies: [dependency.href] })
  expect(() => scriptPlan({ scripts: [{ src: local, type: 'classic' }] }, page)).toThrow(
    'classic worker',
  )
  expect(() => scriptPlan({ dependencies: [local] }, page)).toThrow('classic worker')
  expect(() =>
    scriptPlan({ type: 'classic', scripts: [local], dependencies: [local] }, page),
  ).toThrow('Duplicate')
  expect(() =>
    scriptPlan({ type: 'classic', dependencies: [new URL('data:text/javascript,1')] }, page),
  ).toThrow('HTTPS')
})

test('an empty script list leaves globals untouched and existing globals cannot be replaced', async () => {
  const window = {} as BrowserWindow

  await loadScripts(window, scriptPlan({}, page))

  expect('window' in globalThis).toBe(false)
  expect('document' in globalThis).toBe(false)

  vi.stubGlobal('document', {})

  try {
    await expect(loadScripts(window, scriptPlan({ scripts: [page] }, page))).rejects.toThrow(
      'Cannot replace',
    )
    expect('window' in globalThis).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('forwarding preserves callback receivers and only invokes supported names', () => {
  const gtag = vi.fn()
  const ym = vi.fn()
  const dataLayer: unknown[] = []
  const window = { gtag, ym, dataLayer } as unknown as BrowserWindow

  forwardCall(window, 'gtag', ['event', 'buy'])
  forwardCall(window, 'ym', [123, 'reachGoal', 'buy'])
  forwardCall(window, 'dataLayer.push', ['first', 'second'])

  expect(gtag).toHaveBeenCalledWith('event', 'buy')
  expect(gtag.mock.contexts[0]).toBe(window)
  expect(ym).toHaveBeenCalledWith(123, 'reachGoal', 'buy')
  expect(dataLayer).toEqual(['first', 'second'])

  expect(() => forwardCall({} as BrowserWindow, 'gtag', [])).toThrow('Missing worker callback')
  expect(() => forwardCall(window, 'constructor' as 'gtag', [])).toThrow('Unsupported')
})

test('a forwarded asynchronous tag failure is observable by the session', async () => {
  const window = {
    ym: async () => {
      throw new Error('Rejected by tag')
    },
  } as unknown as BrowserWindow

  await expect(forwardCall(window, 'ym', [])).rejects.toThrow('Rejected by tag')
})

test('forwarding waits for an asynchronous worker data layer', async () => {
  const window = {
    dataLayer: {
      push: async () => {
        throw new Error('Rejected by layer')
      },
    },
  } as unknown as BrowserWindow

  await expect(forwardCall(window, 'dataLayer.push', ['event'])).rejects.toThrow(
    'Rejected by layer',
  )
})
