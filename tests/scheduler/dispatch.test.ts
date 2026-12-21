import { expect, test } from 'vitest'
import { createTransport } from '@threadlyjs/runtime'
import { Scheduler } from '@threadlyjs/scheduler'

const source = new URL('../fixtures/jobs.mjs', import.meta.url)

test('warm dispatch posts synchronously and queued views share one private transfer', async () => {
  const transfers: ArrayBuffer[][] = []
  const pool = new Scheduler<URL>((url) => {
    const transport = createTransport(url)
    return {
      ...transport,
      post(message, transfer = []) {
        transfers.push(transfer)
        transport.post(message, transfer)
      },
    }
  }, 1)
  try {
    await pool.run(source, 'id', null)
    const bytes = Uint8Array.of(42)
    const input = { bytes, alias: bytes.subarray(0) }
    const first = pool.run(source, 'echo', input)
    expect(transfers).toHaveLength(2)
    expect(transfers[1]).toHaveLength(0)
    const second = pool.run(source, 'echo', input)
    bytes[0] = 7
    for (const result of await Promise.all([first, second])) {
      const copy = result as typeof input
      expect(copy.bytes[0]).toBe(42)
      expect(copy.bytes.buffer).toBe(copy.alias.buffer)
    }
    expect(transfers[2]).toHaveLength(1)
    expect(transfers[2]![0]!.byteLength).toBe(0)
    expect(bytes[0]).toBe(7)
  } finally {
    await pool.close()
  }
})

test('warm getter reentrancy still checks shutdown before dispatch', async () => {
  const pool = new Scheduler(createTransport, 1)
  await pool.run(source, 'id', null)
  const input = {
    get value() {
      void pool.close()
      return 1
    },
  }
  await expect(pool.run(source, 'echo', input)).rejects.toMatchObject({ code: 'POOL_CLOSED' })
  await pool.close()
})

test('lookahead is bounded, serialized and does not bypass a cancellable queue head', async () => {
  const pool = new Scheduler(createTransport, 1, { pipeline: true, maxQueue: 3 })
  try {
    const id = await pool.run(source, 'id', null)
    const first = pool.run(source, 'wait', 50)
    const second = pool.run(source, 'id', null)
    const controller = new AbortController()
    const third = pool.run(source, 'echo', 3, { signal: controller.signal })
    const last = pool.run(source, 'echo', 4)
    expect(pool.stats()).toMatchObject({ active: 2, queued: 2, workers: 1 })
    await expect(pool.run(source, 'id', null)).rejects.toMatchObject({ code: 'QUEUE_FULL' })
    controller.abort()
    await expect(third).rejects.toMatchObject({ name: 'AbortError' })
    expect(await Promise.race([first.then(() => 1), second.then(() => 2)])).toBe(1)
    expect(await Promise.all([first, second, last])).toEqual([id, id, 4])
  } finally {
    await pool.close()
  }
})

test('a timed request stays on the host until dispatch and can expire there', async () => {
  const pool = new Scheduler(createTransport, 1, { pipeline: true })
  try {
    const id = await pool.run(source, 'id', null)
    const first = pool.run(source, 'wait', 50)
    const second = pool.run(source, 'id', null, { timeoutMs: 5 })
    expect(pool.stats()).toMatchObject({ active: 1, queued: 1 })
    await expect(second).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(await first).toBe(id)
  } finally {
    await pool.close()
  }
})

test('worker loss rejects both posted calls without replaying either', async () => {
  const pool = new Scheduler(createTransport, 1, { pipeline: true })
  try {
    await pool.run(source, 'id', null)
    const state = new SharedArrayBuffer(4)
    const calls = [pool.run(source, 'crash', state), pool.run(source, 'increment', state)]
    const next = pool.run(source, 'echo', 3)
    const failed = { status: 'rejected', reason: { code: 'WORKER_FAILED' } }
    expect(await Promise.allSettled(calls)).toMatchObject([failed, failed])
    expect(await next).toBe(3)
    expect(new Int32Array(state)[0]).toBe(1)
  } finally {
    await pool.close()
  }
})

test('forced shutdown settles both posted calls and the remaining FIFO', async () => {
  const pool = new Scheduler(createTransport, 1, { pipeline: true })
  await pool.run(source, 'id', null)
  const calls = Promise.allSettled(['block', 'id', 'id'].map((key) => pool.run(source, key, null)))
  await pool.close(5)
  for (const result of await calls) {
    expect(result).toMatchObject({ status: 'rejected', reason: { code: 'SHUTDOWN_TIMEOUT' } })
  }
  expect(pool.stats()).toEqual({ active: 0, queued: 0, workers: 0, retiring: 0 })
})

test('cancelled middle and tail jobs release capacity and preserve FIFO order', async () => {
  const pool = new Scheduler(createTransport, 1, { maxQueue: 4 })
  try {
    const gate = pool.run(source, 'wait', 25)
    const counter = new SharedArrayBuffer(4)
    const stop = new AbortController()
    const first = pool.run(source, 'increment', counter)
    const middle = pool.run(source, 'increment', counter, { signal: stop.signal })
    const second = pool.run(source, 'increment', counter)
    const tail = pool.run(source, 'increment', counter, { signal: stop.signal })
    stop.abort('skip')
    const last = pool.run(source, 'increment', counter)
    await expect(middle).rejects.toBe('skip')
    await expect(tail).rejects.toBe('skip')
    await gate
    expect(await Promise.all([first, second, last])).toEqual([0, 1, 2])
  } finally {
    await pool.close()
  }
})

test('startup timeouts are configurable and separate from task deadlines', async () => {
  const delayed = new URL('../fixtures/slow-start-worker.mjs', import.meta.url)
  expect(() => new Scheduler(createTransport, 1, { startupTimeoutMs: 0 })).toThrow(RangeError)
  const impatient = new Scheduler(createTransport, 1, { startupTimeoutMs: 1 })
  try {
    await expect(impatient.run(delayed, 'echo', null)).rejects.toMatchObject({
      code: 'STARTUP_TIMEOUT',
    })
  } finally {
    await impatient.close()
  }

  const patient = new Scheduler(createTransport, 1, { startupTimeoutMs: 30_000 })
  try {
    await expect(patient.run(delayed, 'echo', 42, { timeoutMs: 1 })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    await expect(patient.run(delayed, 'echo', 42)).resolves.toBe(42)
  } finally {
    await patient.close()
  }
})

test('dedicated submissions cannot share a pipelined worker in either direction', async () => {
  const pool = new Scheduler(createTransport, 1, { pipeline: true })
  const state = new Int32Array(new SharedArrayBuffer(8))

  try {
    const id = await pool.run(source, 'id', null)
    const first = pool.run(source, 'wait', 10)
    const isolated = pool.run(source, 'crashAfterWrite', state.buffer, {
      isolation: 'dedicated',
    })

    expect(pool.stats()).toMatchObject({ active: 1, queued: 1 })
    expect(await first).toBe(id)

    await expect.poll(() => Atomics.load(state, 0)).toBe(1)
    const next = pool.run(source, 'id', null)
    expect(pool.stats()).toMatchObject({ active: 1, queued: 1 })

    Atomics.store(state, 1, 1)
    Atomics.notify(state, 1)

    await expect(isolated).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    expect(await next).not.toBe(id)
  } finally {
    await pool.close(0)
  }
})

test('dedicated calls release capacity on abort and timeout', async () => {
  const pool = new Scheduler(createTransport, 1)
  const controller = new AbortController()
  const state = new Int32Array(new SharedArrayBuffer(4))

  try {
    const call = pool.run(source, 'cooperative', state.buffer, {
      isolation: 'dedicated',
      signal: controller.signal,
    })

    await expect.poll(() => Atomics.load(state, 0)).toBe(1)
    controller.abort('stop')
    await expect(call).rejects.toBe('stop')

    const timed = pool.run(source, 'block', null, { isolation: 'dedicated', timeoutMs: 100 })
    await expect(timed).rejects.toMatchObject({ name: 'TimeoutError' })
    await expect(pool.run(source, 'id', null)).resolves.toBeTypeOf('number')
  } finally {
    await pool.close()
  }
})

test('unknown isolation fails before ownership transfer', async () => {
  const pool = new Scheduler(createTransport, 1)
  const bytes = new ArrayBuffer(4)

  try {
    const call = pool.run(source, 'echo', bytes, {
      // @ts-expect-error Validate untyped callers too.
      isolation: 'unknown',
      transfer: [bytes],
    })

    await expect(call).rejects.toThrow('Invalid task isolation')
    expect(bytes.byteLength).toBe(4)
  } finally {
    await pool.close()
  }
})
