import { afterEach, expect, expectTypeOf, test } from 'vitest'
import {
  actor,
  fixed,
  mutex,
  entry,
  thread,
  ThreadlyError,
  pool,
  bindTask,
  shutdown,
  shared,
  type Shared,
  type SharedJson,
} from '@threadlyjs/core'

const source = new URL('../fixtures/module-worker.mjs', import.meta.url)
const generated = new URL('../fixtures/generated-worker.mjs', import.meta.url)
afterEach(shutdown)

test('explicit module entries preserve signatures and work without a plugin', async () => {
  const add = thread(entry<(a: number, b: number) => number>(source, 'add'))
  expectTypeOf(add).parameters.toEqualTypeOf<[number, number]>()
  expectTypeOf(add).returns.toEqualTypeOf<Promise<number>>()
  expect(await add(10, 20)).toBe(30)
  expect(() => entry(source, 1 as unknown as string)).toThrow('task name')
  expect(() => thread((x: number) => x * 2)).toThrow('compiler')
  const workers = pool({ size: 1, maxQueue: 1 })
  try {
    await expect(workers.run(entry<() => void>(source, 'missing'), [])).rejects.toThrow(
      'Unknown task',
    )
    const echo = entry<(value: Uint8Array) => Uint8Array>(source, 'echo')
    const bytes = Uint8Array.of(9)
    const result = workers.run(echo, [bytes], { transfer: [bytes.buffer] })
    expect(bytes.byteLength).toBe(0)
    expect(await result).toEqual(Uint8Array.of(9))
  } finally {
    await workers.close()
  }
})

test('a task runs on either pool with its original signature and ownership rules', async () => {
  const echo = thread(entry<(data: Uint8Array) => Promise<Uint8Array>>(source, 'echo'))
  const workers = pool({ size: 1 })
  try {
    const bytes = Uint8Array.of(9)
    const first = echo.run([bytes], { transfer: [bytes.buffer] })
    expectTypeOf(first).toEqualTypeOf<Promise<Uint8Array>>()
    expect(bytes.byteLength).toBe(0)
    const result = await first
    const second = workers.run(echo, [result], { timeoutMs: 5000 })
    expectTypeOf(second).toEqualTypeOf<Promise<Uint8Array>>()
    await shutdown()
    expect(await second).toEqual(Uint8Array.of(9))
    expect(result.byteLength).toBe(1)
    await expect(echo.run([result], { signal: AbortSignal.abort('stop') })).rejects.toBe('stop')
    await workers.close()
    const closed = workers.run(echo, [result])
    await expect(closed).rejects.toBeInstanceOf(ThreadlyError)
    await expect(closed).rejects.toMatchObject({ code: 'POOL_CLOSED' })
    await expect(echo(result)).resolves.toEqual(result)
  } finally {
    await workers.close()
  }
})

test('a generated task keeps its captured snapshot across pools', async () => {
  const input = { count: 0 }
  const task = bindTask(generated, 'snapshot', [input])
  input.count = 10
  const workers = pool({ size: 1 })
  try {
    expect(await task.run([])).toBe(1)
    expect(await workers.run(task, [])).toBe(1)
    expect(await workers.run(task, [])).toBe(1)
  } finally {
    await workers.close()
  }
})

test('shared graphs retain identity across explicit arguments and compiler captures', async () => {
  const record = shared({ count: 0 })
  type State = Shared<{ count: number }>
  const increment = thread(entry<(value: State) => number>(source, 'increment'))
  const results = await Promise.all([increment(record), increment(record)])
  expect(results.sort()).toEqual([0, 1])
  const captured = bindTask(generated, 'increment', [record])
  expect(await captured(record)).toBe(true)
  expect(record.count).toBe(3)
  const echo = thread(entry<(value: State) => State>(source, 'echo'))
  const copy = await echo(record)
  copy.count = 10
  expect(record.count).toBe(10)
  const alias = thread(entry<(a: State, b: State) => boolean>(source, 'alias'))
  expect(await alias(record, copy)).toBe(true)
  const nested = thread(entry<(arg: { record: State }) => { record: State }>(source, 'echo'))
  expect(await alias(record, (await nested({ record })).record)).toBe(true)
})

test('ordinary captures snapshot once at binding, then clone per invocation', async () => {
  const state = { count: 0 }
  const job = bindTask(generated, 'snapshot', [state])
  state.count = 100
  expect(await job()).toBe(1)
  expect(await job()).toBe(1)
  expect(state.count).toBe(100)
})

test('shutting down the default pool releases workers and allows later calls', async () => {
  const id = thread(entry<() => number>(source, 'id'))
  const original = await id()
  const accepted = id()
  const closing = shutdown()
  expect(shutdown()).toBe(closing)
  await expect(id()).rejects.toThrow('Pool is closed')
  await expect(accepted).resolves.toBe(original)
  await closing
  expect(await id()).not.toBe(original)
})

test('fixed records and mutex aliases survive the worker boundary', async () => {
  const values = fixed({ x: 'f64' })
  const echo = thread(entry<(input: typeof values) => typeof values>(source, 'echo'))
  const view = await echo(values)
  view.x = Math.PI
  expect(values.x).toBe(Math.PI)
  const alias = thread(entry<(a: object, b: object) => boolean>(source, 'alias'))
  const guard = mutex()
  expect(await alias(values, values)).toBe(true)
  expect(await alias(guard, guard)).toBe(true)
  expect(await alias(values, view)).toBe(true)
  const echoGuard = thread(entry<(input: typeof guard) => typeof guard>(source, 'echo'))
  expect(await alias(guard, await echoGuard(guard))).toBe(true)
})

test('shared JSON handles retain their view across worker arguments and captures', async () => {
  type State = SharedJson<{ count: number; nested: { ok: boolean } }>
  const state = shared.json({ count: 1, nested: { ok: true } })
  expectTypeOf(state).toMatchTypeOf<State>()
  const echo = thread(entry<(input: State) => State>(source, 'echo'))
  const view = await echo(state)
  view.write({ count: 2, nested: { ok: false } })
  expect(state.read()).toEqual({ count: 2, nested: { ok: false } })
  const alias = thread(entry<(a: State, b: State) => boolean>(source, 'alias'))
  expect(await alias(state, view)).toBe(true)
  const captured = bindTask(generated, 'alias', [state])
  expect(await captured(state)).toBe(true)
  const nested = thread(entry<(arg: { nested: State }) => { nested: State }>(source, 'echo'))
  expect(await alias(state, (await nested({ nested: state })).nested)).toBe(true)
})

test('an actor method returning a mixed input keeps its original handle carrier', async () => {
  type State = Shared<{ count: number }>
  type Packet = { state: State; loop?: Packet }
  type Echo = new () => { echo(value: Packet): Packet }
  const echo = await actor(entry<Echo>(source, 'Echo'))
  try {
    const record = shared({ count: 0 })
    const packet: Packet = { state: record }
    packet.loop = packet
    const reply = await echo.echo(packet)

    const alias = thread(entry<(a: State, b: State) => boolean>(source, 'alias'))
    expect(await alias(record, reply.state)).toBe(true)
    expect(reply.loop).toBe(reply)
  } finally {
    await echo.dispose()
  }
})

test('restores Map keys and Set members without running custom iterators', async () => {
  const record = shared({ count: 0 })
  const map = new Map([[record, 'shared']])
  map[Symbol.iterator] = () => new Map<typeof record, string>().entries()
  const set = new Set([record])
  set[Symbol.iterator] = () => new Set<typeof record>().values()

  const packet = { record, map, set }
  const echo = thread(entry<(value: typeof packet) => typeof packet>(source, 'echo'))
  const reply = await echo(packet)
  expect(reply.map.get(reply.record)).toBe('shared')
  expect(reply.set.has(reply.record)).toBe(true)
  reply.record.count++
  expect(record.count).toBe(1)
})

test('unsupported mixed containers and accessors reject before ownership transfer', async () => {
  const echo = thread(entry<(value: object) => object>(source, 'echo'))
  const record = shared({ count: 0 })
  const bytes = Uint8Array.of(7)
  const options = { transfer: [bytes.buffer] }

  class Box {
    readonly state = record
  }

  for (const nested of [new Box(), new Error('shared cause', { cause: record })]) {
    await expect(echo.run([{ bytes, nested }], options)).rejects.toThrow('Unsupported container')
    expect(bytes.byteLength).toBe(1)
  }

  let reads = 0
  const get = {
    get value() {
      reads++
      return record
    },
  }
  await expect(echo.run([{ bytes, record, get }], options)).rejects.toThrow('data properties')
  expect(bytes.byteLength).toBe(1)
  expect(reads).toBe(0)

  const cause = { reason: 'ordinary data' }
  expect(await echo(new Error('ordinary cause', { cause }))).toMatchObject({ cause })
})

test('rejects a malformed protocol result before it can escape as a task return value', async () => {
  const malformed = new URL('../fixtures/malformed-worker.mjs', import.meta.url)
  for (const [key, message] of [
    ['empty', 'one task result'],
    ['multiple', 'one task result'],
    ['ambiguous', 'task value envelope'],
    ['invalidInput', 'input reference'],
    ['invalidMixedInput', 'input reference'],
    ['invalidEdge', 'Invalid mixed task value'],
    ['invalidRoot', 'Invalid mixed task value'],
  ] as const) {
    const task = thread(entry<(arg: number) => number>(malformed, key))
    await expect(task(1)).rejects.toThrow(message)
  }
})

test('registered tasks observe cancellation and finish cleanup', async () => {
  const workers = pool({ size: 1 })
  const controller = new AbortController()
  const state = fixed({ started: 'bool', stopped: 'bool' })
  const run = workers.run(
    entry<(input: typeof state) => Promise<void>>(source, 'cooperative'),
    [state],
    { signal: controller.signal },
  )
  try {
    await expect.poll(() => state.started, { timeout: 10_000 }).toBe(true)
    controller.abort()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    await workers.close()
    expect(state.stopped).toBe(true)
  } finally {
    await workers.close(0)
  }
})

test('task.run forwards a deadline and an active abort to the default pool', async () => {
  const state = fixed({ started: 'bool', stopped: 'bool' })
  const pause = thread(entry<(input: typeof state) => Promise<void>>(source, 'cooperative'))
  const controller = new AbortController()
  const call = pause.run([state], { signal: controller.signal })
  // Observe either outcome even if the worker has not started before the assertion fails.
  void call.catch(() => {})
  try {
    await expect.poll(() => state.started, { timeout: 10_000 }).toBe(true)
    controller.abort('replaced')
    await expect(call).rejects.toBe('replaced')
    await shutdown()
    expect(state.stopped).toBe(true)
    await expect(pause.run([state], { timeoutMs: 10 })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
  } finally {
    controller.abort()
    await shutdown()
  }
})

test('mixed arguments and results keep cycles, holes, handle aliases and backing stores', async () => {
  const workers = pool({ size: 1 })
  const bytes = Uint8Array.of(7, 8)
  const state = shared({ count: 0 })
  const fixedState = fixed({ n: 'i32' })
  const guard = mutex()
  type Packet = {
    bytes: Uint8Array
    alias: Uint8Array
    state: typeof state
    items: unknown[]
    self?: Packet
    __proto__: { mixed: string }
  }
  const items = new Array<unknown>(1)
  items.push(state, fixedState, guard)
  const packet: Packet = {
    bytes,
    alias: bytes.subarray(1),
    state,
    items,
    ['__proto__']: { mixed: 'ordinary data' },
  }
  packet.self = packet
  const move = entry<(arg: Packet) => Packet>(source, 'moveMixed')

  try {
    const reply = await workers.run(move, [packet], { transfer: [bytes.buffer] })
    expect(bytes.byteLength).toBe(0)
    expect(reply).not.toBe(packet)
    expect(reply.self).toBe(reply)
    expect(0 in reply.items).toBe(false)
    expect(reply.items[1]).toBe(reply.state)
    expect(reply.bytes.buffer).toBe(reply.alias.buffer)
    expect(reply.alias[0]).toBe(8)
    expect(Object.getPrototypeOf(reply)).toBe(Object.prototype)
    expect(reply.__proto__).toEqual({ mixed: 'ordinary data' })

    const alias = entry<(a: unknown, b: unknown) => boolean>(source, 'alias')
    expect(await workers.run(alias, [state, reply.state])).toBe(true)
    expect(await workers.run(alias, [fixedState, reply.items[2]])).toBe(true)
    expect(await workers.run(alias, [guard, reply.items[3]])).toBe(true)
  } finally {
    await workers.close()
  }
})

test('mixed captures snapshot ordinary data but keep aliases with input handles', async () => {
  const state = shared({ count: 0 })
  const capture = { state, count: 1 }
  const task = bindTask(generated, 'mixedCapture', [capture])
  capture.count = 99
  expect(await task(state)).toEqual({ same: true, count: 1 })
  expect(await task(state)).toEqual({ same: true, count: 1 })
})
