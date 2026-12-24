import { Worker } from 'node:worker_threads'
import { atomic, describeFixed, fixed, type FixedDescriptor } from '@threadlyjs/memory'
import { expect, test } from 'vitest'

function descriptorOf(value: unknown): FixedDescriptor {
  const descriptor = describeFixed(value)
  if (!descriptor) throw new Error('Fixture did not create a fixed record')
  return descriptor
}

test('enforces setter and atomic operand types and preserves native Int32 wrapping', () => {
  const state = fixed({ count: 'i32', done: 'bool' })
  state.count = 0x7fffffff
  state.done = true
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
  }).toThrow(TypeError)
  expect(() => {
    // @ts-expect-error Unknown slots are rejected.
    atomic.add(state, 'missing', 0)
  }).toThrow(TypeError)
  expect(() => {
    // @ts-expect-error Ordinary records lack the shared brand.
    atomic.add({ count: 0 }, 'count', 1)
  }).toThrow(TypeError)
  expect(() => {
    // @ts-expect-error Boolean slots require actual boolean values.
    state.done = 1
  }).toThrow()
  expect(state.count).toBe(10)
  expect(state.done).toBe(true)
})

interface WorkerJob {
  mode: 'increment' | 'lost' | 'produce' | 'consume'
  iterations?: number
  seed?: number
  value?: number
}

async function runWorkers<T>(descriptor: FixedDescriptor, jobs: WorkerJob[]): Promise<T[]> {
  const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  const workers: Worker[] = []
  try {
    return await Promise.all(
      jobs.map((job) => {
        const worker = new Worker(new URL('./atomic-worker.mjs', import.meta.url), {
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
  const state = fixed({ count: 'i32' })
  const workers = 4
  const iterations = 3_000
  const seed = 0x74524c59
  const results = await runWorkers<number[]>(
    descriptorOf(state),
    Array.from({ length: workers }, (_, index) => ({
      mode: 'increment',
      iterations,
      seed: seed + index,
    })),
  )
  const count = workers * iterations
  expect(state.count).toBe(count)
  expect(results.flat().sort((a, b) => a - b)).toEqual(
    Array.from({ length: count }, (_, index) => index),
  )
})

test('separate loads and stores lose updates when workers read before either writes', async () => {
  const state = fixed({ count: 'i32' })
  expect(
    await runWorkers<number>(descriptorOf(state), [{ mode: 'lost' }, { mode: 'lost' }]),
  ).toEqual([0, 0])
  expect(state.count).toBe(1)
})

test('an observing worker sees the value published before completion', async () => {
  const state = fixed({ count: 'i32', done: 'bool' })
  expect(
    await runWorkers(descriptorOf(state), [{ mode: 'consume' }, { mode: 'produce', value: 42 }]),
  ).toEqual([42, true])
  expect(state).toMatchObject({ count: 42, done: true })
})
