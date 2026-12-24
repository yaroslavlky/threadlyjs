import { atomic, fixed, shared, watch, type Shared } from '@threadlyjs/memory'
import { expect, test } from 'vitest'

test('graph snapshots preserve aliases, cycles, signed zero, arbitrary bigint, strings and backing stores', async () => {
  const view = new Uint16Array([5, 6, 7])
  const child = { name: '\ud800漢字', value: -0 }
  const input = {
    child,
    same: child,
    missing: undefined,
    nil: null,
    huge: -(1n << 100n),
    map: new Map([[child, new Set([child])]]),
    now: new Date(12345),
    pattern: /foo/gi,
    numbers: [NaN, Infinity, -Infinity],
    view,
    tail: view.subarray(1),
    self: null as object | null,
  }
  input.self = input
  const root = shared(input)
  expect(root.child).toBe(root.same)
  expect(root.self).toBe(root)
  expect(root.map.get(root.same)?.has(root.child)).toBe(true)
  expect(root.huge).toBe(input.huge)
  expect(Object.is(root.child.value, -0)).toBe(true)
  root.tail[0] = 9
  expect(root.view[1]).toBe(9)
  expect(view[1]).toBe(6)

  const copy = shared.snapshot(root)
  expect(copy.child).toEqual(child)
  expect(copy.child).toBe(copy.same)
  expect(copy.map.get(copy.same)?.has(copy.child)).toBe(true)
  expect(copy.self).toBe(copy)
  expect(copy.view.buffer).toBe(copy.tail.buffer)
  expect(copy.tail.byteOffset).toBe(2)
  expect(copy.numbers).toEqual(input.numbers)
  expect(copy.pattern).toEqual(input.pattern)
  expect(copy.now).toEqual(input.now)
  expect(Object.hasOwn(copy, 'missing')).toBe(true)
  expect(copy.nil).toBeNull()

  const retained = root.child
  await shared.close(root)
  expect(() => retained.value).toThrow(ReferenceError)
})

test('fixed i32 operations wrap while graph RMW preserves Number semantics', async () => {
  const counters = fixed({ count: 'i32', nested: { count: 'i32' }, weight: 'f64' })
  counters.count = 0x7fffffff
  expect(atomic.add(counters, 'count', 1)).toBe(0x7fffffff)
  expect(counters.count).toBe(-0x80000000)
  expect(atomic.compareExchange(counters.nested, 'count', 0, 7)).toBe(0)
  expect(counters.nested.count).toBe(7)
  expect(() => {
    // @ts-expect-error Fixed floats have no native integer RMW.
    atomic.add(counters, 'weight', 1)
  }).toThrow()
  const state = shared({ count: 0x7fffffff, ok: true })
  expect(atomic.add(state, 'count', 1.5)).toBe(0x7fffffff)
  expect(state.count).toBe(0x80000000 + 0.5)
  state.count = -0
  expect(atomic.compareExchange(state, 'count', 0, 1)).toBe(-0)
  expect(state.count).toBe(-0)
  state.count = NaN
  expect(atomic.compareExchange(state, 'count', NaN, Infinity)).toBeNaN()
  expect(state.count).toBe(Infinity)
  expect(() => {
    // @ts-expect-error Graph booleans are not numeric slots.
    atomic.add(state, 'ok', 1)
  }).toThrow()
  await shared.close(state)
})

test('a transaction publishes linked edits once and revokes its lazy draft', async () => {
  const item = { n: 1 }
  const root = shared({ list: [item], item, name: 'before' })
  const before = root.item
  const notification = Promise.withResolvers<string>()
  const stop = watch(root, () => notification.resolve(root.name))
  let leaked: Shared<typeof item> | undefined
  try {
    await shared.transaction(root, (draft) => {
      leaked = draft.item
      draft.item.n++
      draft.list.push({ n: 5 }, draft.item)
      draft.name = 'after'
      expect(draft.list[0]!.n).toBe(2)
    })
    expect(root.item).toBe(before)
    expect(root.list[2]).toBe(before)
    expect(root.list[1]!.n).toBe(5)
    expect(() => leaked!.n).toThrow(ReferenceError)
    expect(await notification.promise).toBe('after')
  } finally {
    stop()
    await shared.close(root)
  }
})

test('exceptions, async edits, aborts and invalid callbacks never publish a partial draft', async () => {
  const root = shared({ text: 'old', data: [1, 2], n: 1 })
  const abort = new AbortController()
  await expect(
    shared.transaction(root, (draft) => {
      draft.text = 'unpublished'
      draft.data.push(3)
      throw Error('fail')
    }),
  ).rejects.toThrow('fail')
  await expect(
    shared.transaction(root, async (draft) => {
      draft.n = 3
    }),
  ).rejects.toThrow('synchronous')
  await expect(
    shared.transaction(
      root,
      (draft) => {
        draft.n++
        abort.abort()
      },
      { signal: abort.signal },
    ),
  ).rejects.toMatchObject({ name: 'AbortError' })
  await expect(
    shared.transaction(root, () => {
      root.n++
    }),
  ).rejects.toThrow('draft')
  await expect(shared.transaction(root, () => {}, { timeoutMs: 0 })).rejects.toMatchObject({
    name: 'TimeoutError',
  })
  expect(shared.snapshot(root)).toEqual({ text: 'old', data: [1, 2], n: 1 })
  await shared.close(root)
})

test('reclaim reuses space and keeps detached live references valid', async () => {
  const root = shared({ key: 'a', entries: [{ n: 7 }] }, { capacity: 4096 })
  const removed = root.entries.pop()!
  for (let i = 0; i < 100; i++) {
    root.key = String(i).repeat(100)
    shared.collect(root)
  }
  expect(removed.n).toBe(7)
  expect(() => {
    root.key = 'x'.repeat(5000)
  }).toThrow()
  expect(root.key).toBe('99'.repeat(100))
  await shared.close(root)
})

test('allocation pressure collects unreachable string bodies without replaying application code', async () => {
  const root = shared({ name: '' }, { capacity: 4096 })
  for (let i = 0; i < 100; i++) root.name = String(i).repeat(100)
  expect(root.name).toBe('99'.repeat(100))
  await shared.close(root)
})

test('a failed numeric edit rolls back both the cache and the new child pin', async () => {
  const root = shared({ child: { key: 1 } })
  expect(() => Reflect.apply(atomic.add, atomic, [root, 'child', 1])).toThrow('number')
  const child = root.child
  Reflect.deleteProperty(root, 'child')
  shared.collect(root)
  expect(child.key).toBe(1)
  await shared.close(root)
})

test('close waits for the caller to drain local transactions', async () => {
  const root = shared({ value: 1 })
  const pending = shared.transaction(root, (draft) => {
    draft.value++
  })
  await expect(shared.close(root)).rejects.toThrow('still in use')
  await pending
  expect(root.value).toBe(2)
  await shared.close(root)
})
