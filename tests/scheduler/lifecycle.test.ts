import { createTransport } from '@threadlyjs/runtime'
import { Scheduler, type JobLease } from '@threadlyjs/scheduler'
import { expect, test, vi } from 'vitest'

const source = new URL('../fixtures/jobs.mjs', import.meta.url)

function lease() {
  const released = Promise.withResolvers<Parameters<JobLease['release']>[0]>()
  const resource = {
    accept: vi.fn<(result: unknown) => void>(),
    release: vi.fn(released.resolve),
  }
  return { resource, released: released.promise }
}

function pauseMessage(type: string) {
  const received = Promise.withResolvers<() => void>()
  let paused = false
  const create = (url: URL) => {
    const transport = createTransport(url)
    return {
      ...transport,
      listen(onMessage: (message: unknown) => void, onFailure: (error: Error) => void) {
        return transport.listen((message) => {
          if (!paused && (message as { type: string }).type === type) {
            paused = true
            received.resolve(() => onMessage(message))
          } else {
            onMessage(message)
          }
        }, onFailure)
      },
    }
  }
  return { create, received: received.promise }
}

test('releases leases rejected at admission, removed from the queue, or still starting', async () => {
  const ready = pauseMessage('ready')
  const pool = new Scheduler(ready.create, 1, { size: 1, maxQueue: 1 })
  try {
    const startup = lease()
    const startupAbort = new AbortController()
    const starting = pool.run(source, 'id', null, { signal: startupAbort.signal }, startup.resource)
    await ready.received

    const queued = lease()
    const queueAbort = new AbortController()
    const waiting = pool.run(source, 'id', null, { signal: queueAbort.signal }, queued.resource)
    expect(pool.stats()).toMatchObject({ active: 1, queued: 1 })
    expect(queued.resource.release).not.toHaveBeenCalled()

    const rejected = lease()
    await expect(pool.run(source, 'id', null, {}, rejected.resource)).rejects.toMatchObject({
      code: 'QUEUE_FULL',
    })

    queueAbort.abort()
    await expect(waiting).rejects.toBe(queueAbort.signal.reason)
    startupAbort.abort()
    await expect(starting).rejects.toBe(startupAbort.signal.reason)

    for (const submission of [startup, queued, rejected]) {
      await expect(submission.released).resolves.toBe('cancelled')
      expect(submission.resource.release).toHaveBeenCalledExactlyOnceWith('cancelled')
      expect(submission.resource.accept).not.toHaveBeenCalled()
    }
  } finally {
    await pool.close(0)
  }
})

test('accepts a successful result before release and settles handler errors without accepting them', async () => {
  const pool = new Scheduler(createTransport, 1)
  try {
    const success = lease()
    success.resource.accept.mockImplementation((value) => {
      expect(value).toBe('reply')
      expect(success.resource.release).not.toHaveBeenCalled()
    })
    await expect(pool.run(source, 'echo', 'reply', {}, success.resource)).resolves.toBe('reply')
    expect(success.resource.accept).toHaveBeenCalledExactlyOnceWith(
      'reply',
      expect.any(AbortSignal),
    )
    expect(success.resource.release).toHaveBeenCalledExactlyOnceWith('settled')

    const invalidResult = lease()
    const failure = new Error('result could not be accepted')
    invalidResult.resource.accept.mockImplementation(() => {
      throw failure
    })
    await expect(pool.run(source, 'echo', 'reply', {}, invalidResult.resource)).rejects.toBe(
      failure,
    )
    expect(invalidResult.resource.release).toHaveBeenCalledExactlyOnceWith('settled')

    const handlerError = lease()
    await expect(
      pool.run(source, 'increment', {}, {}, handlerError.resource),
    ).rejects.toMatchObject({
      name: 'RangeError',
    })
    expect(handlerError.resource.accept).not.toHaveBeenCalled()
    expect(handlerError.resource.release).toHaveBeenCalledExactlyOnceWith('settled')
  } finally {
    await pool.close(0)
  }
})

test('cancellation rejects the caller but a late reply still owns the lease until acknowledged', async () => {
  const result = pauseMessage('result')
  const pool = new Scheduler(result.create, 1)
  try {
    const submission = lease()
    const controller = new AbortController()
    const call = pool.run(source, 'echo', 42, { signal: controller.signal }, submission.resource)
    const deliver = await result.received
    controller.abort()
    await expect(call).rejects.toBe(controller.signal.reason)
    expect(submission.resource.release).not.toHaveBeenCalled()
    deliver()
    await expect(submission.released).resolves.toBe('settled')
    expect(submission.resource.release).toHaveBeenCalledExactlyOnceWith('settled')
    expect(submission.resource.accept).not.toHaveBeenCalled()
  } finally {
    await pool.close(0)
  }
})

test('a queued deadline prevents posting even before the timeout callback runs', async () => {
  const result = pauseMessage('result')
  const pool = new Scheduler(result.create, 1)
  const state = new Int32Array(new SharedArrayBuffer(4))
  const now = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
  try {
    const first = pool.run(source, 'echo', 42)
    const deliver = await result.received
    const next = pool.run(source, 'increment', state.buffer, { timeoutMs: 1000 })
    expect(pool.stats().queued).toBe(1)

    // Advance the deadline without running timers, then make the slot available.
    clock.mockReturnValue(now + 1000)
    deliver()

    await expect(first).resolves.toBe(42)
    await expect(next).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(Atomics.load(state, 0)).toBe(0)
    await expect(pool.run(source, 'echo', 9)).resolves.toBe(9)
  } finally {
    clock.mockRestore()
    await pool.close(0)
  }
})

test('forced retirement retains an active cancelled lease until worker join', async () => {
  const termination = Promise.withResolvers<void>()
  const joined = Promise.withResolvers<void>()
  const pool = new Scheduler((url: URL) => {
    const transport = createTransport(url)
    return {
      ...transport,
      async terminate() {
        await transport.terminate()
        joined.resolve()
        await termination.promise
      },
    }
  }, 1)
  const state = new Int32Array(new SharedArrayBuffer(8))
  const controller = new AbortController()
  const submission = lease()
  try {
    const call = pool.run(
      source,
      'crashAfterWrite',
      state.buffer,
      { signal: controller.signal },
      submission.resource,
    )
    await expect.poll(() => Atomics.load(state, 0)).toBe(1)
    controller.abort()
    await expect(call).rejects.toBe(controller.signal.reason)
    await joined.promise
    expect(submission.resource.release).not.toHaveBeenCalled()
    termination.resolve()
    await expect(submission.released).resolves.toBe('terminated')
    expect(submission.resource.release).toHaveBeenCalledExactlyOnceWith('terminated')
    expect(submission.resource.accept).not.toHaveBeenCalled()
  } finally {
    termination.resolve()
    await pool.close(0)
  }
})

test.each([
  { join: 'confirmed', reason: 'terminated' },
  { join: 'unproven', reason: 'lost' },
  { join: 'failed', reason: 'lost' },
])('holds both posted pipeline leases until a $join join is resolved', async ({ join, reason }) => {
  const termination = Promise.withResolvers<void>()
  const pool = new Scheduler(
    (url: URL) => {
      const transport = createTransport(url)
      const endpoint = {
        post: transport.post,
        listen: transport.listen,
        async terminate() {
          await transport.terminate()
          await termination.promise
          if (join === 'failed') throw new Error('injected termination failure')
        },
      }
      return join === 'unproven' ? endpoint : { ...endpoint, joinsOnTerminate: true }
    },
    1,
    { size: 1, pipeline: true },
  )
  const state = new Int32Array(new SharedArrayBuffer(8))
  try {
    await pool.run(source, 'id', null)
    const first = lease()
    const second = lease()
    const calls = [
      pool.run(source, 'crashAfterWrite', state.buffer, undefined, first.resource),
      pool.run(source, 'increment', state.buffer, undefined, second.resource),
    ]
    const results = Promise.allSettled(calls)
    await expect.poll(() => Atomics.load(state, 0)).toBe(1)
    expect(pool.stats()).toMatchObject({ active: 2, queued: 0 })
    Atomics.store(state, 1, 1)
    Atomics.notify(state, 1)

    const failed = { status: 'rejected', reason: { code: 'WORKER_FAILED' } }
    expect(await results).toMatchObject([failed, failed])
    expect(first.resource.release).not.toHaveBeenCalled()
    expect(second.resource.release).not.toHaveBeenCalled()
    termination.resolve()

    for (const submission of [first, second]) {
      await expect(submission.released).resolves.toBe(reason)
      expect(submission.resource.release).toHaveBeenCalledExactlyOnceWith(reason)
      expect(submission.resource.accept).not.toHaveBeenCalled()
    }
    expect(Atomics.load(state, 0)).toBe(1)
  } finally {
    Atomics.store(state, 1, 1)
    Atomics.notify(state, 1)
    termination.resolve()
    if (join === 'failed') {
      await pool.close(0).catch((error: unknown) => {
        expect(error).toMatchObject({ message: 'injected termination failure' })
      })
    } else {
      await pool.close(0)
    }
  }
})

test('cancellation fences a pending local decoder and close waits for the final release', async () => {
  const pool = new Scheduler(createTransport, 1, { size: 1 })
  const controller = new AbortController()
  const started = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<void>()
  const release = vi.fn()
  const job = pool.run(
    source,
    'id',
    null,
    { signal: controller.signal },
    {
      async accept(_, signal) {
        started.resolve(signal)
        await finish.promise
      },
      release,
    },
  )
  try {
    const signal = await started.promise
    controller.abort()
    await expect(job).rejects.toBe(controller.signal.reason)
    expect(signal.aborted).toBe(true)
    const closed = pool.close()
    expect(pool.stats().active).toBe(1)
    expect(release).not.toHaveBeenCalled()
    finish.resolve()
    await closed
    expect(release).toHaveBeenCalledExactlyOnceWith('settled')
  } finally {
    finish.resolve()
    await pool.close()
  }
})

test('forced close waits for a cancelled result decoder to release its lease', async () => {
  let workerExit: Promise<void> | undefined
  const pool = new Scheduler((url: URL) => {
    const transport = createTransport(url)
    return {
      post: transport.post,
      listen: transport.listen,
      terminate() {
        // Model a host that requests termination without waiting for a worker join.
        workerExit = transport.terminate()
        return Promise.resolve()
      },
    }
  }, 1)
  const started = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<void>()
  const release = vi.fn()
  const job = pool.run(
    source,
    'id',
    null,
    {},
    {
      async accept(_, signal) {
        started.resolve(signal)
        await finish.promise
      },
      release,
    },
  )
  try {
    const signal = await started.promise
    const closed = pool.close(0)
    const settled = vi.fn()
    void closed.then(settled, settled)
    await expect(job).rejects.toMatchObject({ code: 'SHUTDOWN_TIMEOUT' })
    expect(signal.aborted).toBe(true)
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(pool.stats().active).toBe(1)
    expect(release).not.toHaveBeenCalled()
    expect(settled).not.toHaveBeenCalled()

    finish.resolve()
    await closed
    expect(release).toHaveBeenCalledExactlyOnceWith('settled')
    expect(pool.stats().active).toBe(0)
  } finally {
    finish.resolve()
    await pool.close(0)
    await workerExit
  }
})

test.each(['ready', 'result'] as const)(
  'an elapsed drain deadline prevents posting when %s arrives before the timer callback',
  async (message) => {
    const delayed = pauseMessage(message)
    const pool = new Scheduler(delayed.create, 1)
    const state = new Int32Array(new SharedArrayBuffer(4))
    const now = performance.now()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
    try {
      const first =
        message === 'ready'
          ? pool.run(source, 'increment', state.buffer)
          : pool.run(source, 'echo', 42)
      const deliver = await delayed.received
      const next = pool.run(source, 'increment', state.buffer)
      const calls = Promise.allSettled([first, next])
      expect(pool.stats().queued).toBe(1)
      const closed = pool.close(1000)

      clock.mockReturnValue(now + 1000)
      deliver()

      const [active, queued] = await calls
      const timeout = { status: 'rejected', reason: { code: 'SHUTDOWN_TIMEOUT' } }
      if (message === 'ready') expect(active).toMatchObject(timeout)
      expect(queued).toMatchObject(timeout)
      expect(Atomics.load(state, 0)).toBe(0)
      await closed
    } finally {
      clock.mockRestore()
      await pool.close(0)
    }
  },
)

test.each(['factory', 'listen'] as const)(
  'close(0) reentered from transport %s does not orphan a worker',
  async (phase) => {
    let spawned: ReturnType<typeof createTransport> | undefined
    const pool = new Scheduler((url: URL) => {
      if (phase === 'factory') void pool.close(0)
      const transport = (spawned = createTransport(url))
      return {
        ...transport,
        listen(...args: Parameters<typeof transport.listen>) {
          if (phase === 'listen') void pool.close(0)
          return transport.listen(...args)
        },
      }
    }, 1)
    try {
      await expect(pool.run(source, 'id', null)).rejects.toMatchObject({ code: 'SHUTDOWN_TIMEOUT' })
      await pool.close()
      expect(pool.stats()).toEqual({ active: 0, queued: 0, workers: 0, retiring: 0 })
    } finally {
      await pool.close()
      await spawned?.terminate()
    }
  },
)
