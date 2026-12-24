import { createTransport } from '@threadlyjs/runtime'
import { Connection, type Transport } from '@threadlyjs/scheduler'
import { expect, test, vi } from 'vitest'
import { type FrameAdapter, SharedFrames } from '../../packages/scheduler/src/rpc/frames.js'

const length = 32 * 1024
type Message = {
  type: string
  input?: unknown
  value?: unknown
  frame?: Record<string, unknown>
}

async function worker(
  sharedFrames = true,
  patch: {
    send?: (message: Message) => Message
    receive?: (message: Message) => Message
  } = {},
  frameAdapter?: FrameAdapter,
) {
  const sent: Message[] = []
  const received: Message[] = []
  const port = createTransport(new URL('./frames-worker.mjs', import.meta.url))
  const failure = vi.fn()
  const transport: Transport = {
    ...port,
    post(message, transfer) {
      const typed = message as Message
      sent.push(typed)
      port.post(patch.send?.(typed) ?? message, transfer)
    },
    listen(onMessage, onFailure) {
      return port.listen((message) => {
        const typed = message as Message
        received.push(typed)
        onMessage(patch.receive?.(typed) ?? message)
      }, onFailure)
    },
  }
  const client = new Connection(transport, failure, undefined, {
    sharedFrames,
    ...(frameAdapter ? { frameAdapter } : {}),
  })

  try {
    await client.run('echo', null)
    return {
      client,
      failure,
      sent,
      received,
      requests: () => sent.filter(({ type }) => type === 'run').slice(1),
      results: () => received.filter(({ type }) => type === 'result').slice(1),
    }
  } catch (error) {
    await client.close()
    throw error
  }
}

test('real workers reuse both pools without sharing application input or result storage', async () => {
  const { client, requests, results } = await worker()
  try {
    const source = new Uint8Array(length).fill(19)
    const pending = client.run('remember', source)
    source.fill(95)
    const first = await pending

    const second = await client.run('echo', new Uint8Array(length).fill(23))
    expect(await client.run('recall', null)).toEqual(new Uint8Array(length).fill(19))
    expect(first).toEqual(new Uint8Array(length).fill(19))
    expect(second).toEqual(new Uint8Array(length).fill(23))
    expect((first as Uint8Array).buffer).toBeInstanceOf(ArrayBuffer)
    expect(source[0]).toBe(95)

    for (const [first, second] of [requests(), results()]) {
      expect(first?.frame?.pool).toBeInstanceOf(SharedArrayBuffer)
      expect(second?.frame).toMatchObject({ slot: first?.frame?.slot, generation: 2 })
      expect(second?.frame).not.toHaveProperty('pool')
    }

    const buffer = new Uint8Array(length).fill(63).buffer
    const reply = await client.run('echo', buffer)
    expect(reply).toBeInstanceOf(ArrayBuffer)
    expect(new Uint8Array(reply as ArrayBuffer)).toEqual(new Uint8Array(buffer))
  } finally {
    await client.close()
  }
})

test('native transfer keeps detachment semantics in both directions', async () => {
  const { client, requests, results } = await worker()
  try {
    const source = new Uint8Array(length).fill(17)
    const pending = client.run('move', source, [source.buffer])
    expect(source.byteLength).toBe(0)
    expect(await pending).toEqual(new Uint8Array(length).fill(17))
    expect(await client.run('savedLength', null)).toBe(0)

    expect(requests()[0]).not.toHaveProperty('frame')
    expect(results()[0]).not.toHaveProperty('frame')
  } finally {
    await client.close()
  }
})

test('a trusted envelope adapter preserves metadata around the single private binary leaf', async () => {
  const bytes = new Uint8Array(length).fill(82)
  const metadata = { items: ['kept'] }
  const input = { kind: 'wrapped', items: [bytes, metadata], metadata }
  const adapter = vi.fn(() => ({
    bytes,
    path: ['items', '0'],
    template: { ...input, items: [null, metadata] },
  }))
  const { client, requests, results } = await worker(true, {}, adapter)
  adapter.mockClear()
  try {
    const result = (await client.run('echo', input)) as typeof input
    expect(result).toEqual(input)
    expect(result.metadata).toBe(result.items[1])
    expect((result.items[0] as Uint8Array).buffer).toBeInstanceOf(ArrayBuffer)
    expect(requests()[0]?.frame?.wrapper).toBeDefined()
    expect(results()[0]?.frame?.wrapper).toBeDefined()
    expect(adapter).toHaveBeenCalledOnce()

    await client.run('echo', input, [bytes.buffer])
    expect(bytes.byteLength).toBe(0)
    expect(requests()[1]?.frame).toBeUndefined()
    expect(adapter).toHaveBeenCalledOnce()
  } finally {
    await client.close()
  }
})

test('lifecycle hooks observe successful posts and valid replies, not dispatch failures or loss', async () => {
  const { client } = await worker()
  const events: string[] = []
  const lifecycle = {
    dispatched: () => events.push('dispatched'),
    settled: () => events.push('settled'),
  }
  try {
    const pending = client.run('echo', new Uint8Array(length), [], false, lifecycle)
    expect(events).toEqual(['dispatched'])
    await pending
    expect(events).toEqual(['dispatched', 'settled'])

    events.length = 0
    await expect(client.run('fail', null, [], false, lifecycle)).rejects.toThrow(
      'test handler error',
    )
    expect(events).toEqual(['dispatched', 'settled'])

    events.length = 0
    await expect(client.run('echo', () => {}, [], false, lifecycle)).rejects.toMatchObject({
      name: 'DataCloneError',
    })
    expect(events).toEqual([])

    const lost = client.run('crash', new Uint8Array(length), [], false, lifecycle)
    expect(client.requestStop()).toBe(true)
    await expect(lost).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    expect(events).toEqual(['dispatched'])
  } finally {
    await client.close()
  }
})

test('closing during startup prevents a post and dispatch notification', async () => {
  const post = vi.fn()
  const client = new Connection({ post, listen: () => vi.fn(), terminate: async () => {} }, vi.fn())
  const dispatched = vi.fn()
  const pending = client.run('echo', null, [], false, { dispatched, settled: vi.fn() })
  await client.close()
  await expect(pending).rejects.toMatchObject({ code: 'WORKER_CLOSED' })
  expect(post).not.toHaveBeenCalled()
  expect(dispatched).not.toHaveBeenCalled()
})

test('a custom transport that throws when terminating still reports lost work once', async () => {
  const terminationError = new Error('termination unproven')
  const terminate = vi.fn(() => {
    throw terminationError
  })
  const failure = vi.fn()
  let onMessage!: (message: unknown) => void
  const client = new Connection(
    {
      post() {},
      listen(handler) {
        onMessage = handler
        return () => {}
      },
      terminate,
    },
    failure,
  )
  onMessage({ version: 1, type: 'ready', keys: ['run'] })
  const pending = client.run('run', null)
  onMessage({ version: 1, type: 'fault' })

  await expect(pending).rejects.toMatchObject({ code: 'INVALID_PROTOCOL' })
  await expect(client.close()).rejects.toBe(terminationError)
  await expect(client.close()).rejects.toBe(terminationError)
  expect(failure).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})

test('unsupported shapes retain native backing stores, aliases and validation', async () => {
  const { client, requests, results } = await worker()
  try {
    const buffer = new Uint8Array(length + 4).fill(51)
    buffer[0] = 92
    const slice = (await client.run('echo', buffer.subarray(4))) as Uint8Array
    expect(slice.byteOffset).toBe(4)
    expect(new Uint8Array(slice.buffer)).toEqual(buffer)

    const view = new Uint8Array(length)
    const nested = (await client.run('echo', { left: view, right: view })) as Record<
      string,
      unknown
    >
    expect(nested.left).toBe(nested.right)
    const resizable = new ArrayBuffer(length, { maxByteLength: length * 2 })
    expect(await client.run('echo', resizable)).toMatchObject({ resizable: true })
    await client.run('echo', Buffer.alloc(length))
    const shared = new Uint8Array(new SharedArrayBuffer(length))
    expect(((await client.run('echo', shared)) as Uint8Array).buffer).toBeInstanceOf(
      SharedArrayBuffer,
    )

    const getPrototypeOf = vi.fn(() => Reflect.getPrototypeOf(view))
    await expect(client.run('echo', new Proxy(view, { getPrototypeOf }))).rejects.toMatchObject({
      name: 'DataCloneError',
    })
    expect(getPrototypeOf).not.toHaveBeenCalled()
    expect(requests().every(({ frame }) => frame === undefined)).toBe(true)
    // The native Node Buffer is restored by structured clone as a regular Uint8Array.
    expect(results().filter(({ frame }) => frame !== undefined)).toHaveLength(1)
  } finally {
    await client.close()
  }
})

test('a cancel is native control and a cooperative framed call can settle before reuse', async () => {
  const { client, sent, requests, results } = await worker()
  try {
    const bytes = new Uint8Array(length).fill(31)
    const pending = client.run('cancel', bytes)
    expect(client.requestStop()).toBe(true)
    expect(await pending).toEqual(bytes)
    expect(await client.run('echo', bytes)).toEqual(bytes)
    expect(sent.find(({ type }) => type === 'cancel')).not.toHaveProperty('frame')
    expect(requests()[1]?.frame?.generation).toBe(2)
    expect(results()[1]?.frame?.generation).toBe(2)
  } finally {
    await client.close()
  }
})

test('exit rejects both calls without replaying and a replacement gets fresh storage', async () => {
  const first = await worker()
  let pool: unknown
  try {
    const active = first.client.run('crash', new Uint8Array(length))
    const lookahead = first.client.run('echo', new Uint8Array(length), [], true)
    expect(first.client.requestStop()).toBe(true)
    for (const result of await Promise.allSettled([active, lookahead])) {
      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'WORKER_FAILED' } })
    }
    const requests = first.requests()
    expect(requests).toHaveLength(2)
    pool = requests[0]?.frame?.pool
    expect(pool).toBeInstanceOf(SharedArrayBuffer)
    expect(first.failure).toHaveBeenCalledOnce()
  } finally {
    await first.client.close()
  }

  const replacement = await worker()
  try {
    expect(await replacement.client.run('echo', new Uint8Array(length))).toEqual(
      new Uint8Array(length),
    )
    const frame = replacement.requests()[0]?.frame
    expect(frame?.pool).toBeInstanceOf(SharedArrayBuffer)
    expect(frame?.pool).not.toBe(pool)
    expect(frame?.generation).toBe(1)
  } finally {
    await replacement.client.close()
  }
})

test.each(['legacy ready', 'default host', 'setup cannot clone SAB'])(
  '%s keeps RPC native',
  async (mode) => {
    const peer = await worker(mode !== 'default host', {
      receive(message) {
        if (mode === 'legacy ready' && message.type === 'ready') {
          return { ...message, frames: undefined } as Message
        }
        return message
      },
      send(message) {
        if (mode === 'setup cannot clone SAB' && message.type === 'frameSetup') {
          throw new DOMException('Cannot clone SAB', 'DataCloneError')
        }
        return message
      },
    })
    try {
      const bytes = new Uint8Array(length)
      expect(await peer.client.run('echo', bytes)).toEqual(bytes)
      expect(peer.requests()[0]).not.toHaveProperty('frame')
      expect(peer.results()[0]).not.toHaveProperty('frame')
      expect(peer.sent.some(({ type }) => type === 'frameSetup')).toBe(
        mode === 'setup cannot clone SAB',
      )
    } finally {
      await peer.client.close()
    }
  },
)

test.each([
  { slot: -1 },
  { generation: 0 },
  { used: length + 1 },
  { codec: 9 },
  { session: 0 },
  { pool: new SharedArrayBuffer(4) },
  { wrapper: { template: {}, path: ['__proto__'] } },
])('a malformed reply closes the connection: %o', async (change) => {
  const { client, failure } = await worker(true, {
    receive(message) {
      return message.frame ? { ...message, frame: { ...message.frame, ...change } } : message
    },
  })
  try {
    await expect(client.run('allocate', length)).rejects.toMatchObject({ code: 'INVALID_PROTOCOL' })
    expect(failure).toHaveBeenCalledOnce()
  } finally {
    await client.close()
  }
})

test('invalid request metadata closes instead of delivering a result', async () => {
  const { client, failure, received } = await worker(true, {
    send(message) {
      return message.frame ? { ...message, frame: { ...message.frame, generation: 99 } } : message
    },
  })
  try {
    await expect(client.run('echo', new Uint8Array(length))).rejects.toMatchObject({
      code: 'INVALID_PROTOCOL',
    })
    expect(failure).toHaveBeenCalledOnce()
    expect(received.at(-1)).toMatchObject({ type: 'fault' })
  } finally {
    await client.close()
  }
})

test('a failed frame post closes and never replays over native RPC', async () => {
  const { client, failure, requests } = await worker(true, {
    send(message) {
      if (message.frame) throw new Error('post failed')
      return message
    },
  })
  try {
    await expect(client.run('echo', new Uint8Array(length))).rejects.toMatchObject({
      code: 'WORKER_FAILED',
    })
    await expect(client.run('echo', null)).rejects.toMatchObject({ code: 'WORKER_FAILED' })
    expect(requests()).toHaveLength(1)
    expect(failure).toHaveBeenCalledOnce()
  } finally {
    await client.close()
  }
})

test('full slots fall back until consumed and reject stale publications', () => {
  const writer = new SharedFrames(1)
  const reader = new SharedFrames(1)
  const bytes = new Uint8Array(length).fill(43)
  const first = writer.write(1, bytes)!
  const second = writer.write(2, bytes)!
  expect(writer.write(3, bytes)).toBeUndefined()
  expect(reader.read(1, first)).toEqual(bytes)
  expect(reader.read(2, second)).toEqual(bytes)

  const third = writer.write(3, bytes)!
  expect(third).toMatchObject({ slot: first.slot, generation: first.generation + 1 })
  const { pool, ...stale } = first
  expect(pool).toBeInstanceOf(SharedArrayBuffer)
  expect(() => reader.read(1, stale)).toThrow('Invalid shared binary frame')
  expect(() => reader.read(4, third)).toThrow('Invalid shared binary frame')
  expect(reader.read(3, third)).toEqual(bytes)
})
