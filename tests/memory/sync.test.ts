import { Worker } from 'node:worker_threads'
import { afterEach, expect, test, vi } from 'vitest'
import {
  describe as describeRecord,
  describeMutex,
  mutex,
  MutexPoisonedError,
  restoreMutex,
  restore,
  shared,
  watch,
  type Mutex,
  type MutexDescriptor,
} from '@threadlyjs/memory'

function mutexDescriptor(lock: Mutex): MutexDescriptor {
  const descriptor = describeMutex(lock)
  if (!descriptor) throw new Error('Fixture did not create a shared mutex')
  return descriptor
}

function versionWords(value: unknown): Int32Array<SharedArrayBuffer> {
  const descriptor = describeRecord(value)
  if (!descriptor) throw new Error('Fixture did not create a shared record')
  return new Int32Array(descriptor.buffer, descriptor.byteOffset, descriptor.byteLength / 4)
}

function workerResult<T>(worker: Worker): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) => reject(new Error(`Mutex worker exited with code ${code}`)))
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a mutex releases through finally, rejects recursive owners and removes aborted waiters', async () => {
  const lock = mutex()
  const alternate = restoreMutex(structuredClone(mutexDescriptor(lock)))
  const owner = lock.reserveOwner()
  const release = await lock.lock({ owner })
  expect(release.owner).toBe(owner)
  await expect(alternate.lock({ owner })).rejects.toThrow('not reentrant')

  const controller = new AbortController()
  const pending = alternate.lock({ signal: controller.signal })
  const reason = new Error('wanted to stop waiting')
  controller.abort(reason)
  await expect(pending).rejects.toBe(reason)
  await expect(alternate.lock({ signal: controller.signal })).rejects.toBe(reason)

  try {
    throw new Error('work failed')
  } catch (error) {
    expect(error).toEqual(new Error('work failed'))
  } finally {
    release()
  }
  const next = await alternate.lock()
  release()
  await expect(lock.lock({ owner: next.owner })).rejects.toThrow('not reentrant')
  next()
  expect(lock.poison(owner)).toBe(false)
})

test('validates mutex descriptors and reserved owner tokens', async () => {
  const lock = mutex()
  const descriptor = mutexDescriptor(lock)
  expect(describeMutex({ ...lock })).toBeUndefined()
  expect(() => restoreMutex({ ...descriptor, version: 2 } as unknown as MutexDescriptor)).toThrow()
  expect(() => restoreMutex({ ...descriptor, buffer: new SharedArrayBuffer(12) })).toThrow('header')
  expect(() => restoreMutex({ ...descriptor, buffer: new SharedArrayBuffer(8) })).toThrow('buffer')
  expect(() =>
    restoreMutex({ ...descriptor, buffer: new SharedArrayBuffer(12, { maxByteLength: 24 }) }),
  ).toThrow('fixed')
  await expect(lock.lock({ owner: 100 })).rejects.toThrow('reserved')
  expect(() => lock.poison(0)).toThrow('reserved')
})

test('a mutex serializes real workers across async critical sections', async () => {
  const descriptor = mutexDescriptor(mutex())
  const counter = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  const iterations = 100
  const workers = Array.from(
    { length: 3 },
    () =>
      new Worker(new URL('./sync-worker.mjs', import.meta.url), {
        workerData: { descriptor, counter, iterations },
      }),
  )
  try {
    expect(await Promise.all(workers.map(workerResult))).toEqual(['done', 'done', 'done'])
    expect(new Int32Array(counter)[0]).toBe(workers.length * iterations)
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()))
  }
})

test('a supervisor poisons a dead worker lease and releases other waiters with an error', async () => {
  const lock = mutex()
  const descriptor = mutexDescriptor(lock)
  const owner = lock.reserveOwner()
  const other = lock.reserveOwner()
  const worker = new Worker(new URL('./sync-worker.mjs', import.meta.url), {
    workerData: { descriptor, owner },
  })
  try {
    expect(await workerResult<number>(worker)).toBe(owner)
    const pending = lock.lock()
    expect(lock.poison(other)).toBe(false)
    await worker.terminate()
    expect(lock.poison(owner)).toBe(true)
    await expect(pending).rejects.toBeInstanceOf(MutexPoisonedError)
    await expect(lock.lock()).rejects.toBeInstanceOf(MutexPoisonedError)
    expect(lock.poison(owner)).toBe(false)
  } finally {
    await worker.terminate()
  }
})

test('watches version wrap and ignores later writes after unsubscribe', async () => {
  const record = shared({ count: 0 })
  const words = versionWords(record)
  Atomics.store(words, 2, 0x7fffffff)
  const observed: number[] = []
  await new Promise<void>((resolve) => {
    const stop = watch(record, (version) => {
      observed.push(version)
      stop()
      stop()
      resolve()
    })
    record.count = 1
  })
  record.count = 2
  await new Promise((resolve) => setImmediate(resolve))
  expect(observed).toEqual([-0x80000000])
})

test('rechecks changes without waitAsync or notification and clears fallback timers', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('Atomics', Object.create(Atomics, { waitAsync: { value: undefined } }))
  const record = shared({ count: 0 })
  const words = versionWords(record)
  const observed: number[] = []
  const stop = watch(record, (version) => {
    observed.push(version)
    if (version === 1) record.count = 2
  })
  Atomics.store(words, 2, 1)
  await vi.advanceTimersByTimeAsync(50)
  expect(observed).toEqual([1, 2])
  stop()
  expect(vi.getTimerCount()).toBe(0)
  record.count = 3
  await vi.advanceTimersByTimeAsync(50)
  expect(observed).toEqual([1, 2])
})

test('a first subscription activates notifications across previously restored views', async () => {
  const state = shared({ count: 0 })
  const descriptor = describeRecord(state)!
  const writer = restore(structuredClone(descriptor)) as typeof state
  const words = versionWords(state)
  writer.count = 1
  expect(Atomics.load(words, 3)).toBe(0)
  const changed = Promise.withResolvers<number>()
  const stop = watch(state, changed.resolve)
  try {
    expect(Atomics.load(words, 3)).toBe(1)
    writer.count = 2
    expect(await changed.promise).toBe(2)
    expect(restore(descriptor)).toMatchObject({ count: 2 })
  } finally {
    stop()
  }
})
