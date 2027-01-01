import { Worker } from 'node:worker_threads'
import { expect, test, vi } from 'vitest'
import { actor, entry, fixed, pool, shared, thread, shutdown, type Shared } from '@threadlyjs/core'

const worker = new URL('./graph-worker.mjs', import.meta.url)
function makeGraph() {
  return shared({ count: 0, items: [1, 2], metadata: { status: 'running' } })
}
type State = ReturnType<typeof makeGraph>
const edit = entry<
  (data: { state: State; alias: Map<string, State>; bytes: Uint8Array }) => {
    state: State
    node: State['metadata']
    bytes: Uint8Array
  }
>(worker, 'edit')

test('a task restores mixed live aliases, detached bytes and returned child identity', async () => {
  const state = makeGraph()
  const workers = pool({ size: 1 })
  const bytes = new Uint8Array([3])
  try {
    const promise = workers.run(edit, [{ state, alias: new Map([['again', state]]), bytes }], {
      transfer: [bytes.buffer],
    })
    // A cold worker has not negotiated the mixed codec yet. Snapshot timing is unchanged.
    expect(bytes.byteLength).toBe(1)
    bytes[0] = 9
    const result = await promise
    expect(bytes.byteLength).toBe(0)
    expect(result.state).toBe(state)
    expect(result.node).toBe(state.metadata)
    expect(result.bytes[0]).toBe(3)
    expect(shared.snapshot(state)).toEqual({
      count: 1,
      items: [1, 2, 3],
      metadata: { status: 'done' },
    })
    await expect(workers.run(entry<() => number>(worker, 'latest'), [])).rejects.toThrow('expired')
    await workers.run(entry<(s: State) => void>(worker, 'commit'), [state])
    expect(state.metadata.status).toBe('committed')
    expect(state.items[3]).toBe(9)
  } finally {
    await workers.close()
    await shared.close(state)
  }
})

test('a removed child is rooted until the receiver accepts the result', async () => {
  const state = shared({ items: [{ key: 'a' }] })
  try {
    const take = thread(entry<(root: typeof state) => Shared<{ key: string }>>(worker, 'detach'))
    const child = await take(state)
    shared.collect(state)
    expect(child.key).toBe('a')
    expect(state.items.length).toBe(0)
  } finally {
    await shutdown()
    await shared.close(state)
  }
})

test('actor retains its registered graph across mailbox calls and releases at dispose', async () => {
  const state = makeGraph()
  type Recorder = new (state: State) => {
    append(n: number): State
    keep(node: State['metadata']): void
    read(): State['metadata']
  }
  const recorder = await actor(entry<Recorder>(worker, 'Recorder'), state)
  try {
    await expect(shared.close(state)).rejects.toThrow('in use')
    expect(await recorder.append(9)).toBe(state)
    await recorder.keep(state.metadata)
    expect(await recorder.read()).toBe(state.metadata)
    expect(state.items[2]).toBe(9)
  } finally {
    await recorder.dispose()
    await shared.close(state)
  }
})

test('a batch keeps ordinary aliases inside one snapshot and live references across calls', async () => {
  const state = makeGraph()
  const obj = { state, list: [3] }
  const workers = pool({ size: 1 })
  try {
    const echo = entry<(x: typeof obj) => typeof obj>(worker, 'echo')
    const [a, b] = await workers.batch(echo, [[obj], [obj]])
    expect(a).toBe(b)
    expect(a).not.toBe(obj)
    expect(a?.state).toBe(state)
    a?.list.push(4)
    expect(obj.list).toEqual([3])
  } finally {
    await workers.close()
    await shared.close(state)
  }
})

test('abort does not retire the graph until the posted task has really stopped', async () => {
  const state = makeGraph()
  const workers = pool({ size: 1 })
  const control = new Int32Array(new SharedArrayBuffer(8))
  const controller = new AbortController()
  try {
    const call = workers.run(
      entry<(s: State, c: Int32Array) => number>(worker, 'slow'),
      [state, control],
      { signal: controller.signal },
    )
    await expect.poll(() => Atomics.load(control, 0)).toBe(1)
    controller.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    await expect(shared.close(state)).rejects.toThrow('in use')
    Atomics.store(control, 1, 1)
    await workers.close()
    expect(state.count).toBe(17)
  } finally {
    Atomics.store(control, 1, 1)
    await workers.close()
    await shared.close(state)
  }
})

test('confirmed Node exit outside the gate leaves the committed state usable', async () => {
  const state = makeGraph()
  const workers = pool({ size: 1 })
  try {
    await expect(
      workers.run(entry<(s: State) => void>(worker, 'quit'), [state]),
    ).rejects.toMatchObject({
      code: 'WORKER_FAILED',
    })
    await expect(workers.run(entry<(s: State) => State>(worker, 'echo'), [state])).resolves.toBe(
      state,
    )
    expect(state.count).toBe(42)
    shared.collect(state)
  } finally {
    await workers.close()
    await shared.close(state)
  }
})

test('experimental pool frames keep binary arguments and results private across reuse', async () => {
  const workers = pool({ size: 1, sharedFrames: true })
  const bump = entry<(bytes: Uint8Array) => Uint8Array>(worker, 'bump')
  const original = new Uint8Array(64 * 1024)
  try {
    const first = await workers.run(bump, [original])
    for (let i = 0; i < 6; i++) {
      original[0] = i
      const result = await workers.run(bump, [original])
      expect(original[0]).toBe(i)
      expect(result[0]).toBe(i + 1)
      expect(result.buffer).toBeInstanceOf(ArrayBuffer)
    }
    expect(first[0]).toBe(1)
  } finally {
    await workers.close()
  }
})

test('failed actor arguments release new registrations without invalidating the actor', async () => {
  const state = makeGraph()
  const extra = makeGraph()
  type Recorder = new (s: State) => { keep(value: unknown): void; append(n: number): State }
  const recorder = await actor(entry<Recorder>(worker, 'Recorder'), state)
  try {
    await expect(recorder.keep({ extra, fn() {} })).rejects.toThrow()
    await shared.close(extra)
    expect(await recorder.append(4)).toBe(state)
  } finally {
    await recorder.dispose()
    await shared.close(state)
  }
})

test.each(['top-level graph', 'nested fixed handle'] as const)(
  'a v1 worker rejects a %s before detaching its transfer list',
  async (kind) => {
    const legacy = entry<(...args: unknown[]) => unknown>(
      new URL('./legacy-worker.mjs', import.meta.url),
      'echo',
    )
    const workers = pool({ size: 1 })
    const state = kind === 'top-level graph' ? makeGraph() : undefined
    const bytes = Uint8Array.of(42)
    const args = state ? [state, bytes] : [{ nested: { record: fixed({ x: 'i32' }) }, bytes }]
    try {
      await expect(workers.run(legacy, args, { transfer: [bytes.buffer] })).rejects.toMatchObject({
        code: 'INVALID_PROTOCOL',
      })
      expect(bytes[0]).toBe(42)
      expect(await workers.run(legacy, [42])).toBe(42)
    } finally {
      await workers.close()
      if (state) await shared.close(state)
    }
  },
)

test('a transport post failure cannot restore a negotiated transfer', async () => {
  const workers = pool({ size: 1 })
  const state = makeGraph()
  const bytes = Uint8Array.of(42)
  const echo = entry<(...args: unknown[]) => unknown>(worker, 'echo')
  try {
    await expect(workers.run(echo, [42])).resolves.toBe(42)
    const failure = new Error('injected post failure')
    const post = vi.spyOn(Worker.prototype, 'postMessage').mockImplementationOnce(() => {
      expect(bytes.byteLength).toBe(0)
      throw failure
    })
    try {
      await expect(workers.run(echo, [state, bytes], { transfer: [bytes.buffer] })).rejects.toBe(
        failure,
      )
    } finally {
      post.mockRestore()
    }
    expect(bytes.byteLength).toBe(0)
    await expect(workers.run(echo, [9])).resolves.toBe(9)
  } finally {
    await workers.close()
    await shared.close(state)
  }
})

test('a forced shutdown does not post a queued negotiated transfer', async () => {
  const workers = pool({ size: 1, pipeline: true })
  const state = makeGraph()
  const gate = new Int32Array(new SharedArrayBuffer(8))
  const bytes = Uint8Array.of(42)
  const slow = entry<(s: State, gate: Int32Array) => number>(worker, 'slow')
  const legacy = entry<(value: number) => number>(
    new URL('./legacy-worker.mjs', import.meta.url),
    'echo',
  )
  const echo = entry<(s: State, bytes: Uint8Array) => State>(worker, 'echo')
  try {
    const active = workers.run(slow, [state, gate])
    await expect.poll(() => Atomics.load(gate, 0)).toBe(1)
    const head = workers.run(legacy, [1])
    const transfer = workers.run(echo, [state, bytes], { transfer: [bytes.buffer] })
    const results = Promise.allSettled([active, head, transfer])
    expect(workers.stats().queued).toBe(2)
    expect(bytes.byteLength).toBe(1)

    await workers.close(0)

    const rejected = { status: 'rejected', reason: { code: 'SHUTDOWN_TIMEOUT' } }
    expect(await results).toMatchObject([rejected, rejected, rejected])
    expect(bytes[0]).toBe(42)
  } finally {
    await workers.close(0)
    await shared.close(state)
  }
})

test('two writers and two snapshot readers maintain one balance across workers', async () => {
  const total = 250
  const state = shared({ left: 2 * total, right: 0 })
  const control = new Int32Array(new SharedArrayBuffer(4))
  const workers = pool({ size: 4 })
  const task = entry<(s: typeof state, gate: Int32Array, writer: boolean, n: number) => number>(
    worker,
    'contend',
  )
  try {
    const results = await Promise.all(
      [true, false, true, false].map((writer) =>
        workers.run(task, [state, control, writer, total], { timeoutMs: 10000 }),
      ),
    )
    expect(results).toEqual([total, total, total, total])
    expect(shared.snapshot(state)).toEqual({ left: 0, right: 2 * total })
  } finally {
    Atomics.store(control, 0, 4)
    await workers.close()
    await shared.close(state)
  }
}, 15000)
