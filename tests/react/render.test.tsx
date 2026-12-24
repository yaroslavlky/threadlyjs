import { shared } from '@threadlyjs/core'
import { renderToString } from 'react-dom/server'
import { useSharedSnapshot, useSharedState, useSharedValue, useThread } from '@threadlyjs/react'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('an uncompiled callback fails before it can run on the host', () => {
  const compute = vi.fn(() => 42)
  function App() {
    useThread(compute)
    return null
  }

  expect(() => renderToString(<App />)).toThrow('Threadly compiler')
  expect(compute).not.toHaveBeenCalled()
})

test('server rendering can read the initial snapshot without subscribing', () => {
  function App() {
    const state = useSharedState({ ready: true })
    const count = useSharedValue(42)
    return <span>{state.ready && count.value}</span>
  }

  expect(renderToString(<App />)).toBe('<span>42</span>')
})

test('shared hooks report missing isolation instead of emulating shared memory', () => {
  vi.stubGlobal('crossOriginIsolated', false)
  function App() {
    useSharedValue(0)
    return null
  }

  expect(() => renderToString(<App />)).toThrow('cross-origin isolation')
})

test('explicit message mode renders without any shared memory', () => {
  vi.stubGlobal('crossOriginIsolated', false)
  vi.stubGlobal('SharedArrayBuffer', undefined)
  function App() {
    const state = useSharedState({ ready: true }, { mode: 'message' })
    const count = useSharedValue(42, { mode: 'message' })
    return <span>{state.ready && count.value}</span>
  }

  expect(renderToString(<App />)).toBe('<span>42</span>')
})

test('rendering nested data preserves aliases without exposing writable shared nodes', async () => {
  const part = { label: 'ready' }
  const state = shared({ items: [part], selected: part })
  function App() {
    const snapshot = useSharedSnapshot(state)
    expect(snapshot.items[0]).toBe(snapshot.selected)
    expect(snapshot.selected).not.toBe(state.selected)
    return <span>{snapshot.selected.label}</span>
  }

  try {
    expect(renderToString(<App />)).toBe('<span>ready</span>')
  } finally {
    await shared.close(state)
  }
})
