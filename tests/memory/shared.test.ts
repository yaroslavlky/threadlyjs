import { atomic, shared } from '@threadlyjs/memory'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

test('an integer-only initializer still creates a shared graph with JavaScript numbers', async () => {
  const initial = { count: 0x7fffffff }
  const state = shared(initial)
  try {
    expectTypeOf(state.count).toEqualTypeOf<number>()
    expect(atomic.add(state, 'count', 1)).toBe(0x7fffffff)
    expect(state.count).toBe(0x80000000)
    state.count = 0.125
    expect(shared.snapshot(state)).toEqual({ count: 0.125 })
    expect(initial.count).toBe(0x7fffffff)
  } finally {
    await shared.close(state)
  }
})

test('inserts a value copy into an initially empty array and preserves shared links', async () => {
  const state = shared<{ count: number }[]>([])
  const data = { count: 0 }
  try {
    state.push(data)
    data.count++
    state.push(state[0]!)
    expect(state[0]).toBe(state[1])
    expect(state[0]!.count).toBe(0)
    expect(atomic.add(state[0]!, 'count', 2)).toBe(0)
    expect(state[1]!.count).toBe(2)
  } finally {
    await shared.close(state)
  }
})

test('validates keys and own data without invoking accessors', async () => {
  const getter = vi.fn(() => 1)
  const plain = Object.create(null) as { count: number }
  plain.count = 1
  const root = shared({ 1: 2, plain })
  try {
    expect(atomic.add(root, '1', 1)).toBe(2)
    expect(root.plain.count).toBe(1)
  } finally {
    await shared.close(root)
  }
  for (const invalid of [
    null,
    3,
    { constructor: 1 },
    { prototype: 1 },
    JSON.parse('{"__proto__":1}'),
    { [Symbol('field')]: 1 },
    Object.defineProperty({}, 'count', { value: 1 }),
    Object.defineProperty({}, 'count', { enumerable: true, get: getter }),
    Object.create({ count: 1 }),
  ]) {
    expect(() => shared(invalid as object)).toThrow(TypeError)
  }
  expect(getter).not.toHaveBeenCalled()
})

test('fails explicitly without shared memory or browser isolation', () => {
  vi.stubGlobal('crossOriginIsolated', false)
  expect(() => shared({ count: 0 })).toThrow('cross-origin isolation')
  vi.stubGlobal('crossOriginIsolated', undefined)
  vi.stubGlobal('SharedArrayBuffer', undefined)
  expect(() => shared({ count: 0 })).toThrow('SharedArrayBuffer')
})
