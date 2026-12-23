import { serve, type Transport } from '@threadlyjs/scheduler'
import { afterEach, expect, test, vi } from 'vitest'
import { forwardKey, setupKey, taskKey } from '../../packages/browser/src/protocol.js'
import { createSession } from '../../packages/browser/src/session.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function start<Input = number>(handlers: Record<string, (input: unknown) => unknown> = {}) {
  const page = {} as { ym: (value: number) => void }
  vi.stubGlobal('window', page)

  let receive: (message: unknown) => void
  let dispatch: (message: unknown) => void
  let crash: (reason: Error) => void
  const cleanup = vi.fn()
  const terminate = vi.fn(async () => {})

  const port: Transport = {
    post: (message) => dispatch(message),
    listen(onMessage, onFailure) {
      receive = onMessage
      crash = onFailure
      return () => {}
    },
    terminate,
  }

  const session = createSession<Input, Input>(port, cleanup, { scripts: [] }, ['ym'], 5000)

  serve(
    {
      post: (message) => receive(message),
      listen(onMessage) {
        dispatch = onMessage
        return () => {}
      },
      async terminate() {},
    },
    {
      [setupKey]: () => {},
      [forwardKey]: () => {},
      [taskKey]: (input) => input,
      ...handlers,
    },
  )

  return { page, session, cleanup, terminate, fail: () => crash(new Error('worker lost')) }
}

test('forwards startup calls in order and releases capacity after a flush', async () => {
  const startup = Promise.withResolvers<void>()
  const calls: unknown[] = []
  const { page, session } = start({
    [setupKey]: () => startup.promise,
    [forwardKey]: (call) => calls.push(call),
  })

  try {
    for (let i = 0; i < 64; i++) page.ym(i)

    expect(() => page.ym(64)).toThrow('queue is full')
    expect(calls).toEqual([])

    startup.resolve()
    await session.flush()

    page.ym(65)
    await session.flush()

    expect(calls).toEqual(
      [...Array.from({ length: 64 }, (_, i) => i), 65].map((value) => ({
        name: 'ym',
        args: [value],
      })),
    )
  } finally {
    await session.dispose()
  }
})

test('failed startup rejects queued calls and restores page hooks', async () => {
  const { page, session, cleanup } = start({
    [setupKey]: () => {
      throw new Error('module unavailable')
    },
  })

  page.ym(1)
  const pending = session.run(2)

  await expect(session.ready).rejects.toThrow('module unavailable')
  await expect(pending).rejects.toThrow('module unavailable')
  await expect(session.flush()).rejects.toThrow('module unavailable')
  expect(page).not.toHaveProperty('ym')
  expect(cleanup).toHaveBeenCalledOnce()
})

test('a failed forwarded callback closes the session and prevents replay', async () => {
  const forward = vi.fn(() => {
    throw new Error('tag failed')
  })
  const handler = vi.fn()
  const { page, session } = start({ [forwardKey]: forward, [taskKey]: handler })

  page.ym(1)
  const pending = session.run(2)
  page.ym(3)

  await expect(session.flush()).rejects.toThrow('tag failed')
  await expect(pending).rejects.toThrow('tag failed')
  await expect(session.run(4)).rejects.toThrow('tag failed')
  expect(handler).not.toHaveBeenCalled()
  expect(forward).toHaveBeenCalledOnce()
  expect(page).not.toHaveProperty('ym')
})

test('concurrent calls reject and a user handler error leaves the session usable', async () => {
  const { session } = start({
    [taskKey]: (input) => {
      if (input === 1) throw new Error('user error')
      return input
    },
  })

  try {
    const first = session.run(1)

    await expect(session.run(2)).rejects.toMatchObject({ code: 'WORKER_BUSY' })
    await expect(first).rejects.toThrow('user error')
    await expect(session.run(3)).resolves.toBe(3)
  } finally {
    await session.dispose()
  }
})

test('idle worker failure restores hooks and repeated disposal releases resources once', async () => {
  const { session, page, fail, cleanup, terminate } = start()
  await session.ready

  fail()
  await session.dispose()
  await session.dispose()

  await expect(session.run(1)).rejects.toMatchObject({ code: 'WORKER_FAILED' })
  expect(page).not.toHaveProperty('ym')
  expect(cleanup).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})

test('input getters cannot submit a second run while the first is being cloned', async () => {
  const { session } = start<{ value: number }>()
  let nested: Promise<{ value: number }> | undefined

  try {
    const first = session.run({
      get value() {
        nested = session.run({ value: 2 })
        return 1
      },
    })

    await expect(nested).rejects.toMatchObject({ code: 'WORKER_BUSY' })
    await expect(first).resolves.toEqual({ value: 1 })

    const invalid = {
      get value(): number {
        throw new Error('getter failed')
      },
    }
    await expect(session.run(invalid)).rejects.toThrow('getter failed')
    await expect(session.run({ value: 3 })).resolves.toEqual({ value: 3 })
  } finally {
    await session.dispose()
  }
})

test('an expired snapshot never reaches the worker', async () => {
  vi.useFakeTimers()
  const handler = vi.fn()
  const { session, terminate } = start<{ value: number }>({ [taskKey]: handler })
  await session.ready

  const result = session.run({
    get value() {
      vi.advanceTimersByTime(5001)
      return 1
    },
  })

  await expect(result).rejects.toMatchObject({ name: 'TimeoutError' })
  expect(handler).not.toHaveBeenCalled()
  expect(terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('forwarding deadlines include time spent waiting for earlier calls', async () => {
  vi.useFakeTimers()
  const first = Promise.withResolvers<void>()
  const forward = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(new Promise(() => {}))
  const { session, page, cleanup } = start({ [forwardKey]: forward })
  await session.ready

  page.ym(1)
  await vi.advanceTimersByTimeAsync(100)
  page.ym(2)
  await vi.advanceTimersByTimeAsync(3900)
  first.resolve()
  await vi.advanceTimersByTimeAsync(1099)

  expect(forward).toHaveBeenCalledTimes(2)
  expect(cleanup).not.toHaveBeenCalled()

  const flushed = expect(session.flush()).rejects.toMatchObject({ name: 'TimeoutError' })
  await vi.advanceTimersByTimeAsync(1)
  await flushed

  expect(cleanup).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('disposing during startup drops queued work and clears timers', async () => {
  vi.useFakeTimers()
  const forward = vi.fn()
  const { page, session, terminate } = start({
    [setupKey]: () => new Promise(() => {}),
    [forwardKey]: forward,
  })

  page.ym(1)
  const pending = session.run(2)
  const flushed = session.flush()
  await session.dispose()

  await expect(pending).rejects.toMatchObject({ code: 'WORKER_CLOSED' })
  await expect(flushed).rejects.toMatchObject({ code: 'WORKER_CLOSED' })
  expect(forward).not.toHaveBeenCalled()
  expect(terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('setup sends only the script list to the worker', async () => {
  const setup = vi.fn()
  const { session } = start({ [setupKey]: setup })

  try {
    await session.ready
    expect(setup.mock.calls[0]?.[0]).toEqual({ scripts: [] })
  } finally {
    await session.dispose()
  }
})

test('disposal terminates once even when page cleanup and hook restoration both fail', async () => {
  const forward = vi.fn()
  const { session, cleanup, terminate, page } = start({ [forwardKey]: forward })
  await session.ready

  Object.defineProperty(page, 'ym', { configurable: false })
  cleanup.mockImplementation(() => {
    page.ym(1)
    throw new Error('Failed to remove a page listener')
  })

  await expect(session.dispose()).rejects.toMatchObject({
    errors: [expect.any(Error), expect.any(AggregateError)],
  })
  await expect(session.dispose()).rejects.toThrow(AggregateError)
  await expect(session.run(1)).rejects.toMatchObject({ code: 'WORKER_CLOSED' })

  page.ym(2)
  expect(forward).not.toHaveBeenCalled()
  expect(cleanup).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})

test('a failed cleanup never hides the original worker failure', async () => {
  const { session, page, cleanup, terminate, fail } = start()
  await session.ready
  cleanup.mockImplementation(() => {
    throw new Error('Cleanup failed')
  })

  fail()

  await expect(session.flush()).rejects.toMatchObject({ code: 'WORKER_FAILED' })
  await expect(session.dispose()).rejects.toThrow(AggregateError)
  expect(page).not.toHaveProperty('ym')
  expect(cleanup).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})
