import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'
import { expect, test } from 'vitest'
import { Arena, type Ref } from '../../packages/memory/src/graph/arena.js'
import {
  edges,
  importGraph,
  importPreparedGraph,
  prepareGraph,
  remapEdges,
  snapshotGraph,
} from '../../packages/memory/src/graph/values.js'
import { valuesContext } from './values-context.js'

function graph<T extends object>(value: T, capacity = 256 * 1024) {
  const arena = Arena.create(capacity)
  const ctx = valuesContext(arena)
  const prepared = prepareGraph((data) => ctx.lookup(data), value)
  const [root, live] = ctx.run(true, () => {
    const ref = importPreparedGraph(ctx, prepared)
    return [ref, ctx.wrap(ref) as T] as const
  })
  const snapshot = () => ctx.run(false, () => snapshotGraph(ctx, root)) as T
  return { arena, ctx, live, root, snapshot }
}

test('round-trips cycles, non-JSON primitives, aliases and JS property order', () => {
  const value = Object.assign(Object.create(null) as Record<string, unknown>, {
    first: 'Ж\ud800'.repeat(48),
    child: { number: -0, nan: NaN, infinity: Infinity, negativeInfinity: -Infinity },
    huge: -(1n << 200n) + 1n,
    short: -23n,
    nil: null,
    yes: true,
    no: false,
    empty: undefined,
  })
  value.alias = value.child
  value.self = value
  value[10] = 'ten'
  value[2] = 'two'
  const { live, snapshot } = graph(value)
  expect(Object.keys(live)).toEqual(Object.keys(value))
  expect(live.self).toBe(live)
  expect(live.child).toBe(live.alias)
  expect(live.first).toBe(value.first)
  expect(Reflect.deleteProperty(live, 'empty')).toBe(true)
  expect('empty' in live).toBe(false)
  expect(Reflect.set(live, 'empty', undefined)).toBe(true)
  expect('empty' in live).toBe(true)
  expect(Reflect.defineProperty(live, 'first', { value: 'no' })).toBe(false)
  expect(Reflect.preventExtensions(live)).toBe(false)
  expect(Reflect.setPrototypeOf(live, {})).toBe(false)

  const copy = snapshot()
  expect(copy).toEqual(value)
  expect(copy).not.toBe(live)
  expect(copy.self).toBe(copy)
  expect(copy.child).toBe(copy.alias)
  expect(copy.child).not.toBe(live.child)
})

test('imports and snapshots deep graphs without recursive traversal', () => {
  const root: { next?: object } = {}
  let node = root
  for (let depth = 0; depth < 1_500; depth++) {
    const next = {}
    node.next = next
    node = next
  }
  node.next = root
  const { snapshot } = graph(root, 2 * 1024 * 1024)
  const copy = snapshot()
  let end = copy
  for (let depth = 0; depth <= 1_500; depth++) end = end.next as typeof root
  expect(end).toBe(copy)
})

test('sparse arrays distinguish holes from undefined and publish structural edits once', () => {
  const input: ({ item: number } | undefined)[] = []
  input[1] = undefined
  input[4_000_000_000] = { item: 1 }
  const { arena, live, snapshot } = graph(input)
  expect(live.length).toBe(4_000_000_001)
  expect(Object.keys(live)).toEqual(['1', '4000000000'])
  expect(0 in live).toBe(false)
  expect(1 in live).toBe(true)
  expect(snapshot()[4_000_000_000]).toEqual({ item: 1 })

  const held = live.at(-1)
  expect(live.pop()).toBe(held)
  live.length = 33
  live[31] = held
  live[32] = undefined
  const version = arena.version
  const value = { item: 32 }
  expect(live.push(value, value)).toBe(35)
  expect(arena.version).toBe(version + 1)
  expect(live[33]).toBe(live[34])
  const inserted = live[33]
  const entries = live.entries()
  live.length = 32
  expect(32 in live).toBe(false)
  expect([...entries].slice(-3)).toEqual([
    [32, undefined],
    [33, inserted],
    [34, inserted],
  ])
  expect(Object.keys(live)).toEqual(['1', '31'])
  expect(live.pop()).toBe(held)
  expect(() => {
    live.length = 0x1_0000_0000
  }).toThrow(RangeError)
})

test('Map and Set keep SameValueZero, identity, insertion order and snapshot iteration', () => {
  const key = {}
  const map = new Map<unknown, unknown>([
    [key, key],
    [NaN, 'nan'],
    [-0, 'zero'],
    [1n << 71n, 'big'],
  ])
  const set = new Set([key, NaN, -0])
  const { live, snapshot } = graph({ key, map, set })
  expect(live.map.get(key)).toBeUndefined()
  expect(live.map.get(live.key)).toBe(live.key)
  expect(live.map.get(NaN)).toBe('nan')
  expect(live.map.get(0)).toBe('zero')
  expect(live.map.get(1n << 71n)).toBe('big')
  expect(live.set.has(live.key)).toBe(true)

  const pair = { label: 'new' }
  live.map.set(pair, pair)
  const copiedKey = [...live.map.keys()].at(-1)
  expect(copiedKey).not.toBe(pair)
  expect(live.map.get(copiedKey)).toBe(copiedKey)
  const before = live.map.keys()
  expect(live.map.delete(NaN)).toBe(true)
  live.map.set(NaN, 'last')
  expect([...before]).toEqual([live.key, NaN, 0, 1n << 71n, copiedKey])
  expect([...live.map.keys()].at(-1)).toBeNaN()
  expect(live.set.add(live.key)).toBe(live.set)
  expect(live.set.size).toBe(3)
  const result = snapshot()
  expect(result.map.get(result.key)).toBe(result.key)
  expect(result.set.has(result.key)).toBe(true)
})

test('binary values share paged backing storage but only export private native copies', () => {
  const buffer = new ArrayBuffer(8_200)
  const inner = new Uint16Array(buffer, 4092, 8)
  const outer = new Uint8Array(buffer, 4096, 8)
  const big = new BigInt64Array(buffer, 8192, 1)
  const { live, snapshot, arena } = graph({ buffer, inner, outer, big })
  expect(live.inner.buffer).toBe(live.buffer)
  expect(live.outer.buffer).toBe(live.buffer)

  const previous = arena.version
  live.inner.set([7, 8, 513, 4], 0)
  expect(arena.version).toBe(previous + 1)
  expect(live.outer[0]).toBe(new Uint8Array(new Uint16Array([513]).buffer)[0])
  live.outer.set(live.outer, 0)
  live.big[0] = -13n
  expect(live.big.at(-1)).toBe(-13n)
  expect(() => live.inner.set([1], 8)).toThrow(RangeError)
  expect(Reflect.set(live.outer, '8', 2)).toBe(false)

  const viewCopy = (live.outer as Uint8Array & { copy(): Uint8Array }).copy()
  const bufferCopy = (live.buffer as ArrayBuffer & { copy(): ArrayBuffer }).copy()
  viewCopy.fill(0)
  new Uint8Array(bufferCopy).fill(0)
  const copy = snapshot()
  expect(copy.outer[0]).not.toBe(0)
  expect(copy.outer.buffer).toBe(copy.buffer)
  expect(copy.inner.buffer).toBe(copy.buffer)
  expect(copy.big[0]).toBe(-13n)
  expect(inner[2]).toBe(0)
})

test('Float16 views preserve non-finite values and use the native half-float conversion', () => {
  const values = new Float16Array([0.1, -0, Infinity, NaN])
  const { live, snapshot } = graph(values)
  expect(live[0]).toBe(Math.f16round(0.1))
  expect(Object.is(live[1], -0)).toBe(true)
  live.set([0.33333], 0)
  expect([...snapshot()]).toEqual([Math.f16round(0.33333), -0, Infinity, NaN])
})

test('Date and RegExp use immutable graph contents and independent local execution', () => {
  const date = new Date(NaN)
  const regexp = /\u{1F642}/gu
  const { live, snapshot } = graph({ date, dateAlias: date, regexp })
  expect(live.date).toBe(live.dateAlias)
  expect(live.date.getTime()).toBeNaN()
  expect(Reflect.set(live.date, 'x', 1)).toBe(false)
  expect(live.date.setTime).toBeUndefined()
  expect(live.regexp.exec('🙂🙂')?.index).toBe(0)
  expect(live.regexp.exec('🙂🙂')?.index).toBe(0)
  expect(live.regexp.lastIndex).toBe(0)
  expect(Reflect.set(live.regexp, 'lastIndex', 1)).toBe(false)
  expect(snapshot().regexp).toEqual(regexp)
})

test('preflight rejects unsupported inputs and does not invoke accessors or run proxy traps under the gate', () => {
  const { live, arena, snapshot } = graph({ item: {} })
  const foreign = graph({ x: 1 })
  const detached = new ArrayBuffer(8)
  const detachedView = new Uint8Array(detached)
  structuredClone(detached, { transfer: [detached] })
  const regexp = /a/g
  regexp.lastIndex = 1
  const invalid = [
    () => 1,
    Symbol(),
    { [Symbol()]: 1 },
    Object.defineProperty({}, 'key', {
      enumerable: true,
      get() {
        throw new Error('getter called')
      },
    }),
    Object.freeze({ key: 1 }),
    { ['__proto__']: 1 },
    new (class Custom {})(),
    new (class extends Map {})(),
    new SharedArrayBuffer(8),
    new Uint8Array(new SharedArrayBuffer(8)),
    new ArrayBuffer(8, { maxByteLength: 16 }),
    detached,
    detachedView,
    new DataView(new ArrayBuffer(8)),
    regexp,
  ]
  for (const value of invalid) {
    expect(() => {
      live.item = { nested: value }
    }).toThrow('Unsupported shared graph value at $[')
  }
  expect(() => {
    live.item = foreign.live
  }).toThrow('Cross-graph handle')
  expect(snapshot()).toEqual({ item: {} })
  let ran = false
  live.item = new Proxy(
    { nested: true },
    {
      ownKeys(target) {
        arena.run(false, () => {
          ran = true
        })
        return Reflect.ownKeys(target)
      },
    },
  )
  expect(ran).toBe(true)
  expect(snapshot()).toEqual({ item: { nested: true } })
})

test('failed growth rolls back all graph edits and reference remapping preserves reachable aliases', () => {
  const child = { message: 'stable' }
  const { live, root, ctx, arena, snapshot } = graph({ list: [child], child })
  const initial = arena.version
  expect(() => live.list.push(child, { message: 'x'.repeat(256 * 1024) })).toThrow(
    expect.objectContaining({ name: 'CapacityError' }),
  )
  expect(arena.version).toBe(initial)
  expect(snapshot().list).toEqual([child])

  const duplicate = arena.run(true, () => {
    const pending: [Ref, Ref][] = []
    const refs = new Map<number, Ref>()
    function allocate(from: Ref): Ref {
      const known = refs.get(from.slot)
      if (known) return known
      const to = arena.allocate(arena.tag(from), arena.read(from).byteLength)
      refs.set(from.slot, to)
      pending.push([from, to])
      return to
    }

    const copy = allocate(root)
    for (let entry = pending.pop(); entry; entry = pending.pop()) {
      const [from, to] = entry
      const bytes = arena.read(from).slice()
      remapEdges(arena.tag(from), bytes, allocate)
      arena.replace(to, bytes)
    }
    const duplicate = ctx.wrap(copy)
    arena.collect(edges)
    return duplicate as typeof live
  })
  expect(duplicate.child).not.toBe(live.child)
  expect(duplicate.list[0]).toBe(duplicate.child)
  expect(duplicate.child.message).toBe('stable')
})

test('a Node worker can publish shared changes without losing cycles, aliases or backing views', async () => {
  const child = { count: 2, label: 'initial' }
  const buffer = new ArrayBuffer(4098)
  const initial = {
    first: child,
    alias: child,
    sparse: Array<{ count: number; label: string }>(4),
    firstView: new Uint8Array(buffer, 4093, 5),
    secondView: new Uint8Array(buffer, 4095, 3),
    self: {},
  }
  initial.self = initial
  const { arena, root, live } = graph(initial)
  const output = await mkdtemp(join(tmpdir(), 'threadly-values-'))
  const token = arena.reserveOwner()
  const gate = new Int32Array(new SharedArrayBuffer(4))
  let worker: Worker | undefined
  try {
    const outfile = join(output, 'worker.mjs')
    await build({
      entryPoints: [fileURLToPath(new URL('./values-worker.ts', import.meta.url))],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
    })
    worker = new Worker(outfile, { workerData: { buffer: arena.buffer, token, root, gate } })
    const exit = new Promise<number>((resolve) => worker?.once('exit', resolve))
    const [result] = await once(worker, 'message')
    expect(result).toEqual({ cycle: true, alias: true })
    expect(() => live.first).toThrow(expect.objectContaining({ name: 'BusyError' }))
    Atomics.store(gate, 0, 1)
    Atomics.notify(gate, 0)
    expect(await exit).toBe(0)
    expect(live.first.count).toBe(-0)
    expect(live.alias.label).toBe('Ж\ud800'.repeat(100))
    expect(live.sparse[4]).toBe(live.first)
    expect(live.firstView[4]).toBe(171)
    expect(live.self).toBe(live)
  } finally {
    Atomics.store(gate, 0, 1)
    Atomics.notify(gate, 0)
    await worker?.terminate()
    arena.retire(token)
    await rm(output, { recursive: true, force: true })
  }
})

test('trusted importGraph uses the same cyclic graph encoding', () => {
  const arena = Arena.create(64 * 1024)
  const ctx = valuesContext(arena)
  const input = new Set<unknown>()
  input.add(input)
  const ref = ctx.run(true, () => importGraph(ctx, input))
  const copy = ctx.run(false, () => snapshotGraph(ctx, ref)) as Set<unknown>
  expect(copy.has(copy)).toBe(true)
})
