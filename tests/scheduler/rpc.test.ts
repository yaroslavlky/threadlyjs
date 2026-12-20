import { createTransport } from '@threadlyjs/runtime'
import { test, expect, vi } from 'vitest'
import { Connection, serve, type Transport } from '@threadlyjs/scheduler'

function pair() {
  const { port1, port2 } = new MessageChannel()
  const wrap = (port: typeof port1): Transport => ({
    post: (value) => port.postMessage(value),
    listen(handler) {
      port.onmessage = (e) => handler(e.data)
      return () => {
        port.onmessage = null
      }
    },
    async terminate() {
      port.close()
    },
  })
  return [wrap(port1), wrap(port2)] as const
}

test('RPC survives handler errors and uncloneable results', async () => {
  const [host, worker] = pair()
  const client = new Connection(host, vi.fn())
  serve(worker, {
    fail() {
      throw new RangeError('range')
    },
    throw() {
      throw 7
    },
    bad: () => () => {},
    ok: async (value) => value,
  })
  try {
    await expect(client.run('constructor', 0)).rejects.toMatchObject({ code: 'UNKNOWN_TASK' })
    await expect(client.run('fail', 0)).rejects.toMatchObject({
      name: 'RangeError',
      message: 'range',
    })
    await expect(client.run('throw', 0)).rejects.toThrow('7')
    await expect(client.run('bad', 0)).rejects.toThrow()
    expect(await client.run('ok', 42)).toBe(42)
  } finally {
    await client.close()
    await worker.terminate()
  }
})

test('worker errors retain mapped locations without disclosing absolute paths', async () => {
  const [host, worker] = pair()
  const client = new Connection(host, vi.fn())
  serve(worker, {
    fail() {
      const error = new RangeError('out of range')
      error.stack = 'RangeError: out of range\n    at calculate (/private/project/task.ts:5:9)'
      throw error
    },
  })

  try {
    await expect(client.run('fail', null)).rejects.toMatchObject({
      name: 'RangeError',
      stack: 'RangeError: out of range\n    at worker task.ts:5:9',
    })
  } finally {
    await client.close()
    await worker.terminate()
  }
})

test('an invalid worker stack frame fails the connection', async () => {
  const [host, worker] = pair()
  const failure = vi.fn()
  const client = new Connection(host, failure)

  try {
    const pending = client.run('test', null)
    worker.post({ type: 'ready', version: 1, keys: ['test'] })
    worker.post({
      type: 'error',
      version: 1,
      id: 1,
      name: 'Error',
      message: 'failed',
      frames: ['/private/project/task.ts:5:9'],
    })

    await expect(pending).rejects.toMatchObject({ code: 'INVALID_PROTOCOL' })
    expect(failure).toHaveBeenCalledOnce()
  } finally {
    await client.close()
    await worker.terminate()
  }
})

test('malformed and future responses retire the connection', async () => {
  const [host, worker] = pair()
  const failure = vi.fn()
  const client = new Connection(host, failure)
  const pending = client.run('test', 1)
  worker.post({ type: 'ready', version: 1, keys: ['test', 'first', 'second'] })
  worker.post({ type: 'result', version: 1, id: 2, value: 2 })
  await expect(pending).rejects.toThrow('protocol')
  expect(failure).toHaveBeenCalledOnce()
  await worker.terminate()
})

test('a stale response cannot complete a later call', async () => {
  const [host, worker] = pair()
  const client = new Connection(host, vi.fn())
  worker.post({ type: 'ready', version: 1, keys: ['test', 'first', 'second'] })
  const first = client.run('first', 0)
  worker.post({ type: 'result', version: 1, id: 1, value: 1 })
  expect(await first).toBe(1)
  const second = client.run('second', 0)
  worker.post({ type: 'result', version: 1, id: 1, value: 10 })
  worker.post({ type: 'result', version: 1, id: 2, value: 2 })
  expect(await second).toBe(2)
  await client.close()
  await worker.terminate()
})

test('a direct connection distinguishes a busy worker from a closed one', async () => {
  const [host, worker] = pair()
  const client = new Connection(host, vi.fn())
  try {
    worker.post({ type: 'ready', version: 1, keys: ['run'] })
    const active = client.run('run', null)
    await expect(client.run('run', null)).rejects.toMatchObject({ code: 'WORKER_BUSY' })
    const closed = expect(active).rejects.toMatchObject({ code: 'WORKER_CLOSED' })
    await client.close()
    await closed
  } finally {
    await client.close()
    await worker.terminate()
  }
})

test('startup timeout settles a pending call and unsubscribes', async () => {
  const [host, worker] = pair()
  const unsubscribe = vi.fn()
  const client = new Connection({ ...host, listen: () => unsubscribe }, vi.fn(), 5)
  await expect(client.run('never', 1)).rejects.toMatchObject({ code: 'STARTUP_TIMEOUT' })
  expect(unsubscribe).toHaveBeenCalledOnce()
  await worker.terminate()
})

test('malformed stale frames and duplicate registry names fail closed', async () => {
  for (const duplicate of [true, false]) {
    const [host, worker] = pair()
    const failed = Promise.withResolvers<Error>()
    const client = new Connection(host, failed.resolve)
    worker.post({ type: 'ready', version: 1, keys: duplicate ? ['x', 'x'] : ['x'] })
    if (!duplicate) {
      const response = client.run('x', 1)
      worker.post({ type: 'result', version: 1, id: 1, value: 1 })
      await response
      worker.post({ type: 'invalid', version: 1, id: 1 })
    }
    await expect(failed.promise).resolves.toMatchObject({
      message: expect.stringMatching(/protocol/),
    })
    await worker.terminate()
  }
})

test('a registered Node module returns promises and fails on worker exit', async () => {
  const port = createTransport(new URL('../fixtures/jobs.mjs', import.meta.url))
  const failure = vi.fn()
  const client = new Connection(port, failure)
  try {
    expect(await client.run('wait', 1)).toBe(await client.run('id', null))
    await expect(client.run('crash', null)).rejects.toThrow('exited')
    expect(failure).toHaveBeenCalledOnce()
  } finally {
    await client.close()
  }
})

test('only completed calls can receive a stale stop without a protocol fault', async () => {
  const [host, worker] = pair()
  const messages: unknown[] = []
  host.listen((message) => messages.push(message), vi.fn())
  serve(worker, { echo: (value) => value })
  try {
    host.post({ version: 1, type: 'run', key: 'echo', id: 1, input: 42 })
    await expect.poll(() => messages.length).toBe(2)
    for (const id of [1, 0, -1, 0.5, '1', 2]) host.post({ version: 1, type: 'cancel', id })
    host.post({ version: 1, type: 'run', key: 'echo', id: 2, input: 7 })
    await expect.poll(() => messages.at(-1)).toMatchObject({ type: 'result', value: 7 })
    expect(messages.slice(2, -1)).toEqual(Array(5).fill({ version: 1, type: 'fault' }))
  } finally {
    await host.terminate()
    await worker.terminate()
  }
})
