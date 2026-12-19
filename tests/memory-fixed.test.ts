import { Worker } from 'node:worker_threads'
import {
  describeFixed,
  fixed,
  restoreFixed,
  watch,
  type FixedDescriptor,
  type FixedSchema,
} from '@threadly/memory'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'

function descriptorOf(value: unknown): FixedDescriptor {
  const descriptor = describeFixed(value)
  if (!descriptor) throw new Error('Fixture did not create an advanced fixed record')
  return descriptor
}

afterEach(() => vi.unstubAllGlobals())

test('creates inferred scalar fields, nested records and checked fixed array strides', () => {
  const state = fixed({
    count: 'i32',
    window: { active: 'bool', weight: 'f64' },
    samples: { kind: 'array', element: 'f32', length: 3 },
    rows: { kind: 'array', element: { active: 'bool', value: 'i64' }, length: 2 },
  })
  expectTypeOf(state.count).toEqualTypeOf<number>()
  expectTypeOf(state.window.active).toEqualTypeOf<boolean>()
  expectTypeOf(state.samples.get(0)).toEqualTypeOf<number>()
  expectTypeOf(state.rows.get(0).value).toEqualTypeOf<bigint>()
  expectTypeOf(state.rows).not.toHaveProperty('set')
  expect(Object.isExtensible(state)).toBe(false)
  expect(state.count).toBe(0)
  expect(state.window.active).toBe(false)
  expect(state.rows.get(0).value).toBe(0n)
  expect(state.samples.get(0)).toBe(0)

  state.count = -0x80000000
  state.window.active = true
  state.window.weight = -0
  const first = state.rows.get(0)
  first.value = 0x7fffffffffffffffn
  state.rows.get(1).value = -0x8000000000000000n
  state.samples.set(0, 0.1)
  state.samples.set(1, -0)
  state.samples.set(2, NaN)
  expect(state.window.weight).toBe(-0)
  expect(state.rows.get(0)).toBe(first)
  expect(state.rows.get(0).value).toBe(0x7fffffffffffffffn)
  expect(state.rows.get(1).value).toBe(-0x8000000000000000n)
  expect(state.samples.get(0)).toBe(Math.fround(0.1))
  expect(state.samples.get(1)).toBe(-0)
  expect(state.samples.get(2)).toBeNaN()
  state.window.weight = Infinity
  expect(state.window.weight).toBe(Infinity)
  state.window.weight = NaN
  expect(state.window.weight).toBeNaN()
  expect(Reflect.set(state, 'rows', null)).toBe(false)
  expect(Reflect.set(state.samples, 'length', 5)).toBe(false)
  for (const index of [-1, 3, 0.5, Infinity, NaN]) {
    expect(() => state.samples.get(index)).toThrow('index out of bounds')
    expect(() => state.samples.set(index, 0)).toThrow('index out of bounds')
  }
  expect(() => {
    first.value = 0x8000000000000000n
  }).toThrow('Int64')
  expect(() => {
    state.count = 0x80000000
  }).toThrow('Int32')
})

test('validates UTF-8 bytes before publishing the replacement', () => {
  const state = fixed({ text: { kind: 'utf8', bytes: 8 } })
  expect(state.text).toBe('')
  state.text = '🙂Жa'
  expect(state.text).toBe('🙂Жa')
  expect(() => {
    state.text = '🙂🙂1'
  }).toThrow('capacity')
  expect(() => {
    state.text = '\ud800'
  }).toThrow('well-formed')
  expect(state.text).toBe('🙂Жa')
  state.text = '\ufeffx'
  expect(state.text).toBe('\ufeffx')
  state.text = ''
  expect(state.text).toBe('')

  state.text = 'stable'
  const words = new Int32Array(descriptorOf(state).buffer)
  const data = Math.ceil((16 + Atomics.load(words, 1)) / 8) * 2
  Atomics.store(words, data, 1)
  expect(state.text).toBe('stable')
  expect(() => {
    state.text = 'other'
  }).toThrow('already has a writer')
  expect(state.text).toBe('stable')
})

test('rejects invalid schemas, cycles, and unsupported 64-bit capability', () => {
  const cycle: Record<string, unknown> = {}
  cycle.next = cycle
  const read = vi.fn(() => 'i32')
  for (const schema of [
    {},
    { key: 'f16' },
    { key: { kind: 'utf8', bytes: 0 } },
    { key: { kind: 'utf8', bytes: 65_537 } },
    { key: { kind: 'array', length: 0, element: 'i32' } },
    { key: { kind: 'array', length: 16_384, element: { kind: 'utf8', bytes: 1_024 } } },
    { key: { kind: 'record', fields: {} } },
    { key: { kind: 'utf8', bytes: 10, extra: true } },
    { constructor: 'i32' },
    { [Symbol('field')]: 'i32' },
    Object.defineProperty({}, 'key', { enumerable: true, get: read }),
    cycle,
  ]) {
    expect(() => fixed(schema as FixedSchema)).toThrow()
  }
  expect(read).not.toHaveBeenCalled()
  vi.stubGlobal('BigInt64Array', undefined)
  expect(() => fixed({ weight: 'f64' })).toThrow('BigInt64Array')
  expect(fixed({ count: 'i32' }).count).toBe(0)
})

test('validates canonical descriptors and restores the same nested bytes', () => {
  const state = fixed({ B: 'i32', A: 'i32' })
  const descriptor = descriptorOf(state)
  expect(descriptor.schema).toBe('{"A":"i32","B":"i32"}')
  const restored = restoreFixed(structuredClone(descriptor)) as typeof state
  restored.A = 10
  expect(state.A).toBe(10)
  expect(describeFixed({ A: 0 })).toBeUndefined()
  expect(() => restoreFixed({ ...descriptor, schema: '{}' })).toThrow('does not match')
  expect(() => restoreFixed({ ...descriptor, buffer: new SharedArrayBuffer(16) })).toThrow('marker')

  const corrupt = new SharedArrayBuffer(descriptor.buffer.byteLength)
  const bytes = new Uint8Array(corrupt)
  bytes.set(new Uint8Array(descriptor.buffer))
  const schema = '{"B":"i32","A":"i32"}'
  bytes.set(new TextEncoder().encode(schema), 16)
  expect(() => restoreFixed({ ...descriptor, buffer: corrupt, schema })).toThrow('canonical')
  Atomics.store(new Int32Array(corrupt), 1, 0x7fffffff)
  expect(() => restoreFixed({ ...descriptor, buffer: corrupt, schema })).toThrow('metadata length')
})

test('fixed nested updates publish through the ordinary version watcher', async () => {
  const state = fixed({ data: { number: 'f64' } })
  const version = new Promise<number>((resolve) => {
    const stop = watch(state, (value) => {
      stop()
      resolve(value)
    })
  })
  state.data.number = 2.5
  expect(await version).toBe(1)
})

function runWorker(worker: Worker): Promise<unknown> {
  return new Promise((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) => reject(new Error(`Fixed memory worker exited with code ${code}`)))
  })
}

test('real workers observe published strings without torn bytes and share aligned nested scalars', async () => {
  const state = fixed({
    text: { kind: 'utf8', bytes: 1_024 },
    entries: { kind: 'array', element: { sequence: 'i64', weight: 'f64' }, length: 2 },
  })
  const descriptor = descriptorOf(state)
  const gate = new SharedArrayBuffer(8)
  const samples = 1_500
  const values = ['Ж'.repeat(500), '🙂'.repeat(250), 'x'.repeat(950)]
  const workers = [true, false].map(
    (writing) =>
      new Worker(new URL('./memory-fixed-worker.mjs', import.meta.url), {
        workerData: { descriptor, gate, samples, values, writing },
      }),
  )
  try {
    const [writer, reader] = await Promise.all(workers.map(runWorker))
    expect(writer).toBe('done')
    expect(reader).toMatchObject({ valid: expect.any(Number), sequence: -123n, weight: -0 })
    expect((reader as { valid: number }).valid).toBeGreaterThan(1)
    expect(state.entries.get(1).sequence).toBe(-123n)
    expect(state.entries.get(1).weight).toBe(-0)
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()))
  }
})
