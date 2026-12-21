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

test('shared records retain identity across explicit arguments and compiler captures', async () => {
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
  const nested = thread(entry<(arg: object) => object>(source, 'echo'))
  await expect(nested({ record })).rejects.toThrow('direct arguments')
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
  await expect(echo({ nested: state } as unknown as State)).rejects.toThrow('direct arguments')
})

test('an actor method returning its shared input keeps its original buffer carrier', async () => {
  type State = Shared<{ count: number }>
  type Echo = new () => { echo(value: State): State }
  const echo = await actor(entry<Echo>(source, 'Echo'))
  try {
    const record = shared({ count: 0 })
    const alias = thread(entry<(a: State, b: State) => boolean>(source, 'alias'))
    expect(await alias(record, await echo.echo(record))).toBe(true)
  } finally {
    await echo.dispose()
  }
})

test('rejects shared handles inside structured-cloned Error, Map and Set values', async () => {
  const echo = thread(entry<(value: object) => object>(source, 'echo'))
  const record = shared({ count: 0 })
  const map = new Map([['shared', record]])
  map[Symbol.iterator] = () => new Map<string, typeof record>().entries()
  const set = new Set([record])
  set[Symbol.iterator] = () => new Set<typeof record>().values()

  for (const value of [map, set, new Error('shared cause', { cause: record })]) {
    await expect(echo(value)).rejects.toThrow('direct arguments')
  }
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
  ] as const) {
    const task = thread(entry<(arg: number) => number>(malformed, key))
    await expect(task(1)).rejects.toThrow(message)
  }
})

test('registered tasks observe cancellation and finish cleanup', async () => {
  const workers = pool({ size: 1 })
  const controller = new AbortController()
  const state = shared({ started: false, stopped: false })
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
  const state = shared({ started: false, stopped: false })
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

test('plain results and mixed handle arguments keep graph identity and reject nested handles', async () => {
  const workers = pool({ size: 1 })
  const echo = entry<(arg: unknown) => unknown>(source, 'echo')
  try {
    const bytes = Uint8Array.of(7, 8)
    const result = (await workers.run(echo, [{ bytes, alias: bytes.subarray(1) }], {
      transfer: [bytes.buffer],
    })) as { bytes: Uint8Array; alias: Uint8Array }
    expect(bytes.byteLength).toBe(0)
    expect(result.bytes.buffer).toBe(result.alias.buffer)
    expect(result.alias[0]).toBe(8)
    const state = shared({ count: 0 })
    await expect(workers.run(echo, [new Error('nested', { cause: state })])).rejects.toThrow(
      'direct arguments',
    )
    const alias = entry<(a: unknown, b: unknown) => boolean>(source, 'alias')
    expect(await workers.run(alias, [state, state])).toBe(true)
  } finally {
    await workers.close()
  }
})
