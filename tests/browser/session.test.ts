import { serve, type Transport } from '@threadlyjs/scheduler'
import { afterEach, expect, test, vi } from 'vitest'
import { forwardKey, setupKey, taskKey } from '../../experiments/browser/src/protocol.js'
import { createSession } from '../../experiments/browser/src/session.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

function start(handlers: Record<string, (input: unknown) => unknown> = {}) {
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

  const session = createSession<number, number>(port, cleanup, [], ['ym'], 5000)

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
  const { page, session } = start({ [forwardKey]: forward })

  page.ym(1)
  page.ym(2)

  await expect(session.flush()).rejects.toThrow('tag failed')
  await expect(session.run(3)).rejects.toThrow('tag failed')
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
