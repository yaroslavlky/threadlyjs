import { expect, expectTypeOf, test } from 'vitest'
import { actor, entry } from 'threadly'

type Counter = new (start: number) => {
  increment(wait?: number): Promise<number>
  read(arg: { value: number }): number
  fail(): Promise<void>
  crash(): never
}

const source = new URL('./fixtures/actor-worker.mjs', import.meta.url)
const counter = entry<Counter>(source, 'Counter')

test('actor mailboxes serialize through rejection and isolate instances', async () => {
  const a = await actor(counter, 0)
  const b = await actor(counter, 10)
  try {
    expectTypeOf<ReturnType<typeof a.increment>>().toEqualTypeOf<Promise<number>>()
    expect(Reflect.get(a, 'reset')).toBeUndefined()
    expect(Reflect.get(a, 'then')).toBeUndefined()
    expect(Reflect.get(a, 'constructor')).toBeUndefined()
    expect(Reflect.get(a, 'toString')).toBeUndefined()
    const value = { value: 42 }
    const calls = [
      a.increment(25),
      a.fail().catch((error) => error.message),
      a.increment(),
      a.read(value),
      b.increment(),
    ]
    value.value = 0
    expect(await Promise.all(calls)).toEqual([1, 'call failed', 2, 42, 11])
  } finally {
    await Promise.all([a.dispose(), b.dispose()])
  }
})

test('construction rejects invalid targets and cleans up', async () => {
  await expect(actor(counter, -1)).rejects.toThrow('negative start')
  await expect(actor(entry<Counter>(source, 'Invalid'), 1)).rejects.toThrow('then')
  await expect(actor(entry<Counter>(source, 'Missing'), 1)).rejects.toThrow('Unknown task')
  expect(() => actor(class {})).toThrow('compiler')
})

test('bounded mailbox drains before idempotent disposal', async () => {
  const a = await actor(counter, 0)
  const calls = Array.from({ length: 64 }, () => a.increment())
  await expect(a.increment()).rejects.toThrow('full')
  const closing = a.dispose()
  expect(a.dispose()).toBe(closing)
  await expect(a.increment()).rejects.toThrow('disposed')
  expect(await Promise.all(calls)).toEqual(calls.map((_, i) => i + 1))
  await closing
})

test('an exited actor rejects queued and future calls without replay', async () => {
  const a = await actor(counter, 1)
  try {
    const pending = await Promise.allSettled([a.crash(), a.increment()])
    expect(pending.map((result) => result.status)).toEqual(['rejected', 'rejected'])
    await expect(a.increment()).rejects.toThrow('exited')
  } finally {
    await a.dispose()
  }
})
