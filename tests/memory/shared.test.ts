import { runInNewContext } from 'node:vm'
import { Worker } from 'node:worker_threads'
import {
  atomic,
  createRestorer,
  describe as describeRecord,
  restore,
  shared,
  type Descriptor,
} from '@threadlyjs/memory'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'

function descriptorOf(value: unknown): Descriptor {
  const descriptor = describeRecord(value)
  if (!descriptor) throw new Error('Fixture did not create a shared record')
  return descriptor
}

test('builds a canonical fixed layout and exposes a closed branded record', () => {
  const initial = { z: true, A: -0x80000000, a: 0x7fffffff } as const
  const state = shared(initial)
  const descriptor = descriptorOf(state)
  expectTypeOf(state.A).toEqualTypeOf<number>()
  expectTypeOf(state.z).toEqualTypeOf<boolean>()
  expect(Object.keys(state)).toEqual(['A', 'a', 'z'])
  expect(Object.getPrototypeOf(state)).toBeNull()
  expect(Object.isExtensible(state)).toBe(false)
  expect(descriptor).toMatchObject({
    kind: 'threadly:shared',
    version: 1,
    byteOffset: 0,
    byteLength: 28,
    fields: [
      ['A', 'i32'],
      ['a', 'i32'],
      ['z', 'bool'],
    ],
  })
  expect(Array.from(new Int32Array(descriptor.buffer))).toEqual([
    0x54485231, 3, 0, 0, -0x80000000, 0x7fffffff, 1,
  ])
  expect(Object.isFrozen(descriptor)).toBe(true)
  expect(Object.isFrozen(descriptor.fields[0])).toBe(true)
  expect(describeRecord(initial)).toBeUndefined()
  expect(describeRecord(null)).toBeUndefined()
  state.A = 5
  state.z = false
  expect(state).toMatchObject({ A: 5, a: 0x7fffffff, z: false })
  expect(initial.A).toBe(-0x80000000)
  expect(Atomics.load(new Int32Array(descriptor.buffer), 2)).toBe(2)
})

test('validates keys and own data without invoking accessors', () => {
  const getter = vi.fn(() => 1)
  const numericName = shared({ 1: 2 })
  expect(atomic.add(numericName, '1', 1)).toBe(2)
  const plain = Object.create(null) as { count: number }
  plain.count = 1
  expect(shared(plain).count).toBe(1)
  const invalidRecords: unknown[] = [
    null,
    3,
    {},
    { count: undefined },
    { count: 0.1 },
    { count: -0 },
    { count: 0x80000000 },
    { count: -0x80000001 },
    { count: NaN },
    { count: Infinity },
    { count: '1' },
    { count: 1n },
    { constructor: 1 },
    { prototype: 1 },
    JSON.parse('{"__proto__":1}'),
    { [Symbol('field')]: 1 },
    Object.defineProperty({}, 'count', { value: 1 }),
    Object.defineProperty({}, 'count', { enumerable: true, get: getter }),
    Object.create({ count: 1 }),
    [1],
    Object.fromEntries(Array.from({ length: 1_025 }, (_, index) => [index, 0])),
  ]
  for (const invalid of invalidRecords) {
    expect(() => shared(invalid as Record<string, number>)).toThrow()
  }
  expect(getter).not.toHaveBeenCalled()
})

test('enforces setter and atomic operand types and preserves native Int32 wrapping', () => {
  const state = shared({ count: 0x7fffffff, done: true })
  expect(atomic.add(state, 'count', 1)).toBe(0x7fffffff)
  expect(state.count).toBe(-0x80000000)
  expect(atomic.sub(state, 'count', 1)).toBe(-0x80000000)
  expect(state.count).toBe(0x7fffffff)
  expect(atomic.exchange(state, 'count', 10)).toBe(0x7fffffff)
  expect(state.count).toBe(10)
  for (const invalid of [-0, 0.5, 0x80000000, Infinity, NaN, true, '1', 1n]) {
    expect(() => {
      state.count = invalid as number
    }).toThrow()
    expect(() => atomic.add(state, 'count', invalid as number)).toThrow()
  }
  expect(() => {
    // @ts-expect-error Boolean slots cannot be used with integer operations.
    atomic.exchange(state, 'done', 0)
  }).toThrow('Int32 shared field')
  expect(() => {
    // @ts-expect-error Unknown slots are rejected.
    atomic.add(state, 'missing', 0)
  }).toThrow('Int32 shared field')
  expect(() => {
    // @ts-expect-error Ordinary records lack the shared brand.
    atomic.add({ count: 0 }, 'count', 1)
  }).toThrow('branded shared record')
  expect(() => {
    // @ts-expect-error Boolean slots require actual boolean values.
    state.done = 1
  }).toThrow()
  expect(state.count).toBe(10)
  expect(state.done).toBe(true)
  expect(Atomics.load(new Int32Array(descriptorOf(state).buffer), 2)).toBe(3)
})

function checkFieldTypes(optional: { count?: number }, mixed: { count: number | boolean }) {
  // @ts-expect-error Optional fields do not define a fixed schema.
  shared(optional)
  // @ts-expect-error A shared field must have a single storage tag.
  shared(mixed)
}

test('types require fixed homogeneous field tags', () => {
  expectTypeOf(checkFieldTypes).returns.toEqualTypeOf<void>()
})

test('reconstructs shared bytes and interns aliases within a single graph', () => {
  const state = shared({ count: 3, done: false })
  const descriptor = descriptorOf(state)
  const [first, second] = structuredClone([descriptor, { ...descriptor }] as const)
  const decode = createRestorer()
  const workerState = decode(first) as typeof state
  expect(decode(second)).toBe(workerState)
  expect(restore(second)).not.toBe(workerState)
  workerState.done = true
  atomic.add(workerState, 'count', 2)
  expect(state).toMatchObject({ count: 5, done: true })
  expect(descriptorOf(workerState).id).toBe(descriptor.id)
  expect(descriptorOf(shared({ count: 0 })).id).not.toBe(descriptor.id)

  const other = descriptorOf(shared({ count: 0, done: false }))
  expect(() => decode({ ...first, buffer: other.buffer })).toThrow('Conflicting')
  expect(() =>
    decode({
      ...first,
      fields: [
        ['count', 'i32'],
        ['different', 'bool'],
      ],
    }),
  ).toThrow('Conflicting')
})

test('checks descriptor brand, buffer geometry, schema and header before restoring', () => {
  const descriptor = descriptorOf(shared({ count: 2, done: false }))
  const { buffer, byteLength, fields } = descriptor
  const getter = vi.fn(() => buffer)
  for (const invalid of [
    { kind: 'incorrect' },
    { version: 2 },
    { id: '' },
    { buffer: new ArrayBuffer(byteLength) },
    { buffer: Object.create(SharedArrayBuffer.prototype) },
    { buffer: new SharedArrayBuffer(byteLength, { maxByteLength: byteLength + 8 }) },
    { byteOffset: -1 },
    { byteOffset: 4 },
    { byteOffset: Number.MAX_SAFE_INTEGER + 1 },
    { byteLength: 8 },
    { byteLength: byteLength + 8 },
    { fields: [fields[0], fields[0]] },
    { fields: [...fields].reverse() },
    { fields: [['__proto__', 'i32'], fields[1]] },
    { fields: [['count', 'float'], fields[1]] },
    { fields: [undefined, fields[1]] },
  ]) {
    expect(() => restore({ ...descriptor, ...invalid } as Descriptor)).toThrow()
  }
  const accessor = Object.defineProperty({ ...descriptor }, 'buffer', { get: getter })
  expect(() => restore(accessor)).toThrow()
  expect(getter).not.toHaveBeenCalled()

  for (const [index, value] of [
    [0, 0],
    [1, 1],
    [3, 2],
    [5, 2],
  ] as const) {
    const corrupt = new SharedArrayBuffer(byteLength)
    const words = new Int32Array(corrupt)
    words.set(new Int32Array(buffer))
    Atomics.store(words, index, value)
    expect(() => restore({ ...descriptor, buffer: corrupt })).toThrow()
  }

  const foreign = runInNewContext('new SharedArrayBuffer(32)') as SharedArrayBuffer
  new Int32Array(foreign, 8).set(new Int32Array(buffer))
  expect(restore({ ...descriptor, buffer: foreign, byteOffset: 8 })).toMatchObject({
    count: 2,
    done: false,
  })
})

afterEach(() => vi.unstubAllGlobals())

test('fails explicitly without shared memory or browser isolation', () => {
  const descriptor = descriptorOf(shared({ count: 0 }))
  vi.stubGlobal('crossOriginIsolated', false)
  expect(() => shared({ count: 0 })).toThrow('cross-origin isolation')
  expect(() => restore(descriptor)).toThrow('cross-origin isolation')
  vi.stubGlobal('crossOriginIsolated', undefined)
  vi.stubGlobal('SharedArrayBuffer', undefined)
  expect(() => shared({ count: 0 })).toThrow('SharedArrayBuffer')
  expect(() => restore(descriptor)).toThrow('SharedArrayBuffer')
})

interface WorkerJob {
  mode: 'increment' | 'lost' | 'produce' | 'consume'
  iterations?: number
  seed?: number
  value?: number
}

async function runWorkers<T>(descriptor: Descriptor, jobs: WorkerJob[]): Promise<T[]> {
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  const workers: Worker[] = []
  try {
    return await Promise.all(
      jobs.map((job) => {
        const worker = new Worker(new URL('./shared-worker.mjs', import.meta.url), {
          workerData: {
            ...job,
            copies: [descriptor, { ...descriptor }],
            gate,
            workers: jobs.length,
          },
        })
        workers.push(worker)
        return new Promise<T>((resolve, reject) => {
          worker.once('message', resolve)
          worker.once('error', reject)
          worker.once('exit', (code) => reject(new Error(`Memory worker exited with code ${code}`)))
        })
      }),
    )
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()))
  }
}

test('real workers return every previous Int32 value exactly once under contention', async () => {
  const state = shared({ count: 0 })
  const workers = 4
  const iterations = 3_000
  const seed = 0x74524c59
  const results = await runWorkers<{ alias: boolean; previous: number[] }>(
    descriptorOf(state),
    Array.from({ length: workers }, (_, index) => ({
      mode: 'increment',
      iterations,
      seed: seed + index,
    })),
  )
  expect(results.every(({ alias }) => alias)).toBe(true)
  const count = workers * iterations
  expect(state.count).toBe(count)
  expect(results.flatMap(({ previous }) => previous).sort((a, b) => a - b)).toEqual(
    Array.from({ length: count }, (_, index) => index),
  )
})

test('separate loads and stores lose updates when workers read before either writes', async () => {
  const state = shared({ count: 0 })
  expect(
    await runWorkers<number>(descriptorOf(state), [{ mode: 'lost' }, { mode: 'lost' }]),
  ).toEqual([0, 0])
  expect(state.count).toBe(1)
})

test('an observing worker sees the value published before completion', async () => {
  const state = shared({ count: 0, done: false })
  expect(
    await runWorkers(descriptorOf(state), [{ mode: 'consume' }, { mode: 'produce', value: 42 }]),
  ).toEqual([42, true])
  expect(state).toMatchObject({ count: 42, done: true })
})
