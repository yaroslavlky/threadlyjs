import { expect, expectTypeOf, test } from 'vitest'
import { bindTask, entry, pool, shared, thread, transferResult } from '@threadlyjs/core'

const source = new URL('../fixtures/batch-worker.mjs', import.meta.url)
const step = thread(entry<(n: number) => number>(source, 'step'))
const remaining = entry<() => number>(source, 'remaining')
const move = entry<(bytes: Uint8Array) => { bytes: Uint8Array; alias: Uint8Array }>(source, 'move')

test('a batch consumes one slot, preserves order and stops after the first error', async () => {
  const workers = pool({ size: 1, maxQueue: 0 })
  try {
    const result = workers.batch(step, [[1], [2], [3]])
    expectTypeOf(result).toEqualTypeOf<Promise<number[]>>()
    expect(await result).toEqual([1, 3, 6])
    const rejected = workers.batch(step, [[1], [-1], [10]])
    await expect(rejected).rejects.toBeInstanceOf(Error)
    await expect(rejected).rejects.not.toBeInstanceOf(RangeError)
    await expect(rejected).rejects.toMatchObject({ name: 'RangeError' })
    expect(await workers.run(step, [0])).toBe(7)
    expect(await workers.batch(step, [])).toEqual([])
    await expect(workers.batch(step, [[1]], { signal: AbortSignal.abort('stop') })).rejects.toBe(
      'stop',
    )
  } finally {
    await workers.close()
  }
})

test('result transfers detach worker views and preserve aliases in single and batched calls', async () => {
  expect(() => transferResult(new ArrayBuffer(4))).toThrow('active worker task')
  const workers = pool({ size: 1 })
  try {
    const bytes = Uint8Array.of(9)
    const copy = await workers.run(move, [bytes])
    expect(copy.bytes).toEqual(bytes)
    expect(copy.alias.buffer).toBe(copy.bytes.buffer)
    expect(await workers.run(remaining, [])).toBe(0)
    const pending = workers.batch(move, [[bytes], [Uint8Array.of(2)]], { transfer: [bytes.buffer] })
    expect(bytes.byteLength).toBe(0)
    expect((await pending).map((result) => result.bytes[0])).toEqual([9, 2])
    expect(await workers.run(remaining, [])).toBe(0)
  } finally {
    await workers.close()
  }
})

test('invalid result transfers do not detach unrelated data or break the next call', async () => {
  const workers = pool({ size: 1 })
  const invalid = entry<(duplicate: boolean) => unknown>(source, 'invalid')
  try {
    await expect(workers.run(invalid, [false])).rejects.toThrow('Unreachable')
    await expect(workers.run(invalid, [true])).rejects.toThrow('unique')
    expect(await workers.run(remaining, [])).toBe(4)
  } finally {
    await workers.close()
  }
})

test('the batch preserves shared input references and compiler captures', async () => {
  const workers = pool({ size: 1 })
  try {
    const record = shared({ count: 0 })
    const generated = new URL('../fixtures/generated-worker.mjs', import.meta.url)
    const task = bindTask(generated, 'increment', [record])
    expect(await workers.batch(task, [[record], [record]])).toEqual([true, true])
    expect(record.count).toBe(2)
  } finally {
    await workers.close()
  }
})

test('dedicated batches share state internally and retire on success and failure', async () => {
  const workers = pool({ size: 1, maxQueue: 0, pipeline: true })
  const options = { isolation: 'dedicated' } as const

  try {
    expect(await workers.run(step, [10])).toBe(10)
    expect(await workers.batch(step, [[1], [2]], options)).toEqual([1, 3])
    expect(workers.stats()).toEqual({ active: 0, queued: 0, workers: 0, retiring: 0 })

    await expect(workers.batch(step, [[7], [-1]], options)).rejects.toThrow('negative')
    expect(await workers.run(step, [0])).toBe(0)

    expect(await workers.run(step, [3], options)).toBe(3)
    expect(await workers.run(step, [0])).toBe(0)
  } finally {
    await workers.close()
  }
})
