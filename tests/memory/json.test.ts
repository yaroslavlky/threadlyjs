import { describeJson, restoreJson, shared, watch, type SharedJson } from '@threadlyjs/memory'
import { expect, expectTypeOf, test, vi } from 'vitest'

test('JSON documents publish independent snapshots of nested data', () => {
  interface World {
    players: { id: number; name: string }[]
    settings: { gravity: number }
  }
  const initial: World = { players: [], settings: { gravity: 9.81 } }
  const world = shared.json(initial)
  expectTypeOf(world).toEqualTypeOf<SharedJson<World>>()
  initial.settings.gravity = 1
  const snapshot = world.read()
  expect(snapshot.settings.gravity).toBe(9.81)
  snapshot.settings.gravity = 2
  world.update((draft) => {
    draft.players.push({ id: 1, name: 'Álex' })
    expect(world.read().players).toEqual([])
  })
  expect(world.read()).toEqual({ players: [{ id: 1, name: 'Álex' }], settings: { gravity: 9.81 } })
  world.write(snapshot)
  snapshot.players.push({ id: 2, name: 'Sam' })
  expect(world.read()).toEqual({ players: [], settings: { gravity: 2 } })
})

test('capacity includes JSON syntax and counts UTF-8 bytes before publication', () => {
  for (const capacity of [0, -1, 0.5, NaN, Infinity, 2 ** 31]) {
    expect(() => shared.json(1, { capacity })).toThrow('capacity')
  }
  expect(() => shared.json('🙂', { capacity: 5 })).toThrow('capacity')
  const value = shared.json('🙂', { capacity: 6 })
  value.write('éé')
  expect(() => value.write('ééa')).toThrow('capacity')
  expect(value.read()).toBe('éé')
  value.write('')
  expect(value.read()).toBe('')
})

test('unsupported data cannot be silently transformed or invoke accessors', () => {
  const getter = vi.fn(() => 1)
  const cycle: unknown[] = []
  cycle.push(cycle)
  for (const data of [
    undefined,
    NaN,
    Infinity,
    -0,
    new Date(),
    1n,
    { missing: undefined },
    new Array(2),
    { [Symbol('key')]: true },
    { toJSON: getter },
    cycle,
    Object.defineProperty({}, 'field', { get: getter, enumerable: true }),
  ]) {
    expect(() => shared.json(data)).toThrow(TypeError)
  }
  expect(getter).not.toHaveBeenCalled()
})

test('aborted updates release the writer and only a successful commit notifies observers', async () => {
  const value = shared.json({ count: 0 }, { capacity: 12 })
  const listener = vi.fn()
  const stop = value.watch(listener)
  const changed = vi.fn()
  const unsubscribe = watch(value, changed)
  try {
    expect(() =>
      value.update((draft) => {
        draft.count = 1
        throw new Error('cancel')
      }),
    ).toThrow('cancel')
    expect(() =>
      value.update(async (draft) => {
        draft.count = 2
      }),
    ).toThrow('synchronous')
    expect(() => value.update(() => value.write({ count: 3 }))).toThrow('reentrant')
    expect(() =>
      value.update((draft) => {
        draft.count = 100
      }),
    ).toThrow('capacity')
    expect(value.read()).toEqual({ count: 0 })
    const restored = restoreJson(structuredClone(describeJson(value)!))
    restored.write({ count: 4 })
    await expect.poll(() => listener.mock.calls).toEqual([[1]])
    await expect.poll(() => changed.mock.calls).toEqual([[1]])
    expect(value.read()).toEqual({ count: 4 })
    stop()
    value.write({ count: 5 })
    await expect.poll(() => changed.mock.calls).toEqual([[1], [2]])
    expect(listener).toHaveBeenCalledTimes(1)
  } finally {
    stop()
    unsubscribe()
  }
})

test('restored handles reject invalid metadata and fail fast on a contended host write', () => {
  const value = shared.json([1])
  const descriptor = describeJson(value)!
  expect(describeJson({ ...value })).toBeUndefined()
  expect(() => restoreJson({ ...descriptor, version: 2 } as unknown as typeof descriptor)).toThrow(
    'format',
  )
  expect(() => restoreJson({ ...descriptor, buffer: new SharedArrayBuffer(16) })).toThrow('header')
  expect(() => restoreJson({ ...descriptor, buffer: new SharedArrayBuffer(8) })).toThrow('size')
  const other = restoreJson(structuredClone(descriptor))
  value.update((draft) => {
    draft.push(2)
    expect(() => other.write([3])).toThrow('already has a writer')
    expect(other.read()).toEqual([1])
  })
  expect(other.read()).toEqual([1, 2])
  const invalid = describeJson(shared.json(null))!
  Atomics.store(new Int32Array(invalid.buffer), 4, 0)
  expect(() => restoreJson(invalid)).toThrow('length')
  const header = new Int32Array(descriptor.buffer)
  Atomics.store(header, 1, 1)
  expect(() => restoreJson(descriptor)).toThrow('size')
})
