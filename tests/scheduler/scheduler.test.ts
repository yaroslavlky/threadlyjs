import { afterEach, describe, expect, test } from 'vitest'
import { Scheduler } from '@threadlyjs/scheduler'
import { createTransport } from '@threadlyjs/runtime'

const source = new URL('../fixtures/jobs.mjs', import.meta.url)
const pools: Scheduler<URL>[] = []

function makePool(size = 1, maxQueue = 4) {
  const pool = new Scheduler(createTransport, 4, { size, maxQueue })
  pools.push(pool)
  return pool
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close(0)))
})

describe('admission and ownership', () => {
  test('bounds concurrent workers, reuses them and applies backpressure before detaching', async () => {
    const pool = makePool(2, 0)
    const jobs = [pool.run(source, 'wait', 20), pool.run(source, 'wait', 20)]
    const buffer = new ArrayBuffer(1)
    const full = pool.run(source, 'echo', buffer, { transfer: [buffer] })
    await expect(full).rejects.toMatchObject({
      code: 'QUEUE_FULL',
      message: 'Worker queue is full',
    })
    expect(buffer.byteLength).toBe(1)
    const ids = new Set(await Promise.all(jobs))
    expect(ids.size).toBe(2)
    expect(ids.has(await pool.run(source, 'id', null))).toBe(true)
  })

  test('queued inputs are snapshots and explicit ownership moves on submission', async () => {
    const pool = makePool()
    const gate = pool.run(source, 'wait', 10)
    const object = { x: 1 }
    const first = pool.run(source, 'echo', object)
    object.x = 2
    const bytes = Uint8Array.of(42)
    const moved = pool.run(source, 'echo', { bytes }, { transfer: [bytes.buffer] })
    expect(bytes.byteLength).toBe(0)
    await gate
    await expect(first).resolves.toEqual({ x: 1 })
    await expect(moved).resolves.toEqual({ bytes: Uint8Array.of(42) })
    const buffer = new ArrayBuffer(8)
    await expect(pool.run(source, 'echo', {}, { transfer: [buffer] })).rejects.toThrow(
      'Unreachable',
    )
    await expect(pool.run(source, 'echo', buffer, { transfer: [buffer, buffer] })).rejects.toThrow(
      'unique',
    )
    expect(buffer.byteLength).toBe(8)
  })

  test('transfer follows cloned instance fields and ignores discarded built-in properties', async () => {
    class Payload {
      bytes = Uint8Array.of(42)
    }
    const pool = makePool()
    const payload = new Payload()
    const moved = pool.run(source, 'echo', payload, { transfer: [payload.bytes.buffer] })
    expect(payload.bytes.byteLength).toBe(0)
    expect(await moved).toEqual({ bytes: Uint8Array.of(42) })
    const buffer = new ArrayBuffer(8)
    const date = Object.assign(new Date(), { buffer })
    await expect(pool.run(source, 'echo', date, { transfer: [buffer] })).rejects.toThrow(
      'Unreachable',
    )
    expect(buffer.byteLength).toBe(8)
  })

  test('retiring workers count toward a zero-capacity queue until termination settles', async () => {
    const retired = Promise.withResolvers<void>()
    const pool = new Scheduler(
      () => ({
        post() {},
        listen() {
          return () => {}
        },
        terminate: () => retired.promise,
      }),
      1,
      { size: 1, maxQueue: 0 },
    )
    const controller = new AbortController()
    const first = pool.run(source, 'id', null, { signal: controller.signal })
    controller.abort()
    const buffer = new ArrayBuffer(4)
    try {
      expect(pool.stats()).toEqual({ queued: 0, active: 0, workers: 0, retiring: 1 })
      await expect(first).rejects.toMatchObject({ name: 'AbortError' })
      await expect(pool.run(source, 'echo', buffer, { transfer: [buffer] })).rejects.toThrow('full')
      expect(buffer.byteLength).toBe(4)
    } finally {
      retired.resolve()
      await pool.close(0)
    }
  })

  test('overriding collection traversal cannot detach an unreachable buffer', async () => {
    const pool = makePool()
    const buffer = new ArrayBuffer(4)
    const map = new Map()
    map.forEach = (callback) => callback(buffer, 0, map)
    await expect(pool.run(source, 'echo', map, { transfer: [buffer] })).rejects.toThrow(
      'Unreachable',
    )
    expect(buffer.byteLength).toBe(4)
  })
})

describe('cancellation and deadlines', () => {
  test('pre-abort, queued abort and running abort release capacity', async () => {
    const pool = makePool()
    const controller = new AbortController()
    const first = pool.run(source, 'block', null, { signal: controller.signal })
    const queued = new ArrayBuffer(4)
    const second = pool.run(source, 'echo', queued, {
      signal: controller.signal,
      transfer: [queued],
    })
    expect(pool.stats().queued).toBe(1)
    expect(queued.byteLength).toBe(0)

    controller.abort()
    const original = new ArrayBuffer(4)
    const third = pool.run(source, 'echo', original, {
      signal: controller.signal,
      transfer: [original],
    })
    for (const result of await Promise.allSettled([first, second, third])) {
      expect(result).toEqual({ status: 'rejected', reason: controller.signal.reason })
    }
    expect(original.byteLength).toBe(4)
    expect(queued.byteLength).toBe(0)
    await expect(pool.run(source, 'id', null)).resolves.toBeTypeOf('number')
  })

  test('a late stop for a synchronous call leaves the next queued request intact', async () => {
    const pool = makePool()
    const id = await pool.run(source, 'id', null)
    const stop = new AbortController()

    // A warm connection posts run immediately. The worker completes its synchronous
    // handler before it can process the next message, even if we abort in this turn.
    const first = pool.run(source, 'echo', 1, { signal: stop.signal })
    const next = pool.run(source, 'id', null)
    stop.abort()

    await expect(first).rejects.toBe(stop.signal.reason)
    await expect(next).resolves.toBe(id)
  })

  test('timeouts include queue time and replace non-cooperative workers', async () => {
    const pool = makePool()
    const id = await pool.run(source, 'id', null)
    const first = pool.run(source, 'block', null, { timeoutMs: 100 })
    await expect(pool.run(source, 'id', null, { timeoutMs: 10 })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    await expect(first).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(await pool.run(source, 'id', null)).not.toBe(id)
  })

  test('cooperative cancellation runs cleanup before the worker accepts another task', async () => {
    const pool = makePool()
    const id = await pool.run(source, 'id', null)
    const state = new Int32Array(new SharedArrayBuffer(4))
    const controller = new AbortController()
    const call = pool.run(source, 'cooperative', state.buffer, { signal: controller.signal })
    await expect.poll(() => Atomics.load(state, 0)).toBe(1)
    controller.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    expect(await pool.run(source, 'id', null)).toBe(id)
    expect(Atomics.load(state, 0)).toBe(2)
  })
})

describe('worker retirement and recovery', () => {
  test('worker loss never replays dispatched side effects', async () => {
    const pool = makePool()
    const count = new SharedArrayBuffer(4)
    const fail = pool.run(source, 'crash', count)
    const next = pool.run(source, 'id', null)
    await expect(fail).rejects.toMatchObject({
      code: 'WORKER_FAILED',
      message: expect.stringContaining('exited'),
    })
    await expect(next).resolves.toBeTypeOf('number')
    expect(new Int32Array(count)[0]).toBe(1)
  })

  test('idle slots expire and can switch module without leaking earlier workers', async () => {
    const pool = new Scheduler(createTransport, 1, { size: 1, idleMs: 1 })
    pools.push(pool)
    const id = await pool.run(source, 'id', null)
    await new Promise((resolve) => setTimeout(resolve, 30))
    const next = await pool.run(source, 'id', null)
    expect(next).not.toBe(id)
    expect(await pool.run(new URL(source), 'id', null)).not.toBe(next)
  })

  test('changing modules starts a fresh failure streak on the same slot', async () => {
    const pool = makePool()
    const other = new URL('?other', source)
    const results = await Promise.allSettled([
      pool.run(source, 'crash', null),
      pool.run(source, 'crash', null),
      pool.run(other, 'crash', null),
      pool.run(other, 'echo', 42),
    ])

    for (const result of results.slice(0, 3)) {
      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'WORKER_FAILED' } })
    }
    expect(results[3]).toEqual({ status: 'fulfilled', value: 42 })
  })

  test('recovery exhaustion rejects only work for the lost module', async () => {
    const pool = makePool(1, 6)
    const broken = new URL('../fixtures/missing.mjs', import.meta.url)
    const results = await Promise.allSettled([
      ...Array.from({ length: 4 }, () => pool.run(broken, 'id', null)),
      pool.run(source, 'echo', 42),
    ])
    expect(results[3]).toMatchObject({
      status: 'rejected',
      reason: { code: 'RECOVERY_EXHAUSTED', message: 'Worker recovery budget exhausted' },
    })
    expect(results[4]).toEqual({ status: 'fulfilled', value: 42 })
  })
})

describe('shutdown', () => {
  test('drains queued jobs on close and rejects new work', async () => {
    const pool = makePool()
    const first = pool.run(source, 'wait', 10)
    const next = pool.run(source, 'id', null)
    const closing = pool.close()
    expect(pool.close()).toBe(closing)
    await expect(pool.run(source, 'id', null)).rejects.toThrow('closed')
    expect(await first).toBe(await next)
    await closing
  })

  test('forces pending work to settle after a bounded shutdown', async () => {
    const pool = makePool()
    const work = pool.run(source, 'block', null)
    const closed = pool.close(10)
    await expect(work).rejects.toMatchObject({ code: 'SHUTDOWN_TIMEOUT' })
    await closed
  })

  test('reentrant cloning cannot admit work after pool shutdown', async () => {
    const pool = makePool()
    const value = {
      get close() {
        void pool.close()
        return 1
      },
    }
    await expect(pool.run(source, 'echo', value)).rejects.toThrow('closed')
    await pool.close()
  })
})
