import { barrier, channel, entry, parallel, shutdown, thread } from '@threadlyjs/core'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'

afterEach(shutdown)

test('a bounded FIFO channel admits the oldest sender when a receiver frees a slot', async () => {
  const queue = channel<string | undefined>(1)
  await queue.send(undefined)
  const accepted: string[] = []
  const first = queue.send('first').then(() => accepted.push('first'))
  const second = queue.send('second').then(() => accepted.push('second'))
  expect(accepted).toEqual([])
  expect(await queue.receive()).toEqual({ done: false, value: undefined })
  await first
  expect(accepted).toEqual(['first'])
  expect(await queue.receive()).toEqual({ done: false, value: 'first' })
  await second
  expect(accepted).toEqual(['first', 'second'])
  expect(await queue.receive()).toEqual({ done: false, value: 'second' })
  queue.close()
})

test('channel close rejects unadmitted sends and drains buffered values', async () => {
  const queue = channel<number>(1)
  await queue.send(1)
  const pending = expect(queue.send(2)).rejects.toThrow('Channel is closed')
  queue.close()
  queue.close()
  await pending
  expect(await queue.receive()).toEqual({ done: false, value: 1 })
  expect(await queue.receive()).toEqual({ done: true, value: undefined })
  await expect(queue.send(3)).rejects.toThrow('Channel is closed')

  const empty = channel(0)
  const receiver = empty.receive()
  empty.close()
  expect(await receiver).toEqual({ done: true, value: undefined })
})

test('zero-capacity channels rendezvous and remove aborted senders and receivers', async () => {
  const queue = channel<number>(0)
  const controller = new AbortController()
  const reason = new Error('stop waiting')
  const dropped = expect(queue.send(1, { signal: controller.signal })).rejects.toBe(reason)
  const deliver = queue.send(2)
  controller.abort(reason)
  await dropped
  expect(await queue.receive()).toEqual({ done: false, value: 2 })
  await deliver

  const next = new AbortController()
  const canceled = expect(queue.receive({ signal: next.signal })).rejects.toBe(reason)
  const receive = queue.receive()
  next.abort(reason)
  await canceled
  await queue.send(3)
  expect(await receive).toEqual({ done: false, value: 3 })
  await expect(queue.receive({ signal: next.signal })).rejects.toBe(reason)
  await expect(queue.send(4, { signal: controller.signal })).rejects.toBe(reason)
  queue.close()
})

test('a barrier releases each complete generation together', async () => {
  const rendezvous = barrier(3)
  const arrived = vi.fn()
  const first = rendezvous.wait().then(arrived)
  const second = rendezvous.wait().then(arrived)
  await Promise.resolve()
  expect(arrived).not.toHaveBeenCalled()
  await Promise.all([first, second, rendezvous.wait()])
  expect(arrived).toHaveBeenCalledTimes(2)
  const next = rendezvous.wait().then(arrived)
  await Promise.resolve()
  expect(arrived).toHaveBeenCalledTimes(2)
  await Promise.all([next, rendezvous.wait(), rendezvous.wait()])
  expect(arrived).toHaveBeenCalledTimes(3)
  rendezvous.close()
})

test('an aborted arrival rejects its cohort and a closed barrier releases its waiters', async () => {
  const rendezvous = barrier(3)
  const abort = new AbortController()
  const reason = new Error('arrival canceled')
  const first = expect(rendezvous.wait()).rejects.toBe(reason)
  const second = expect(rendezvous.wait({ signal: abort.signal })).rejects.toBe(reason)
  abort.abort(reason)
  await Promise.all([first, second])
  await expect(rendezvous.wait({ signal: abort.signal })).rejects.toBe(reason)
  await Promise.all([rendezvous.wait(), rendezvous.wait(), rendezvous.wait()])
  const closing = expect(rendezvous.wait()).rejects.toThrow('Barrier is closed')
  rendezvous.close()
  rendezvous.close()
  await closing
  await expect(rendezvous.wait()).rejects.toThrow('Barrier is closed')
})

test('parallel limits admission, preserves result order and runs real worker tasks', async () => {
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers<string>())
  const task = vi.fn((index: number) => gates[index]!.promise)
  const result = parallel([0, 1, 2, 3], task, { concurrency: 2 })
  expectTypeOf(result).toEqualTypeOf<Promise<string[]>>()
  expect(task.mock.calls).toEqual([[0], [1]])
  gates[1]!.resolve('one')
  await Promise.resolve()
  expect(task.mock.calls).toEqual([[0], [1], [2]])
  gates[2]!.resolve('two')
  await Promise.resolve()
  expect(task.mock.calls).toEqual([[0], [1], [2], [3]])
  gates[3]!.resolve('three')
  gates[0]!.resolve('zero')
  await expect(result).resolves.toEqual(['zero', 'one', 'two', 'three'])

  const source = new URL('../fixtures/module-worker.mjs', import.meta.url)
  const echo = thread(entry<(number: number) => number>(source, 'echo'))
  await expect(parallel([3, 5, 7], echo, { concurrency: 2 })).resolves.toEqual([3, 5, 7])
})

test.each(['abort', 'failure'] as const)(
  'parallel stops admission and drains active tasks on %s',
  async (mode) => {
    const controller = new AbortController()
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const task = vi.fn((index: number) => (index === 0 ? first.promise : second.promise))
    const reason = new Error('stop mapping')
    const settled = vi.fn()
    const result = parallel([0, 1, 2, 3], task, {
      concurrency: 2,
      signal: controller.signal,
    }).catch((error: unknown) => {
      settled(error)
      throw error
    })
    const rejected = expect(result).rejects.toBe(reason)
    if (mode === 'abort') {
      controller.abort(reason)
      first.resolve()
    } else {
      first.reject(reason)
    }
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()
    expect(task.mock.calls).toEqual([[0], [1]])
    second.resolve()
    await rejected
    expect(task.mock.calls).toEqual([[0], [1]])
  },
)

test('concurrency primitives reject invalid sizes and handle empty or pre-aborted input', async () => {
  expect(() => channel(-1)).toThrow('capacity')
  expect(() => barrier(0)).toThrow('parties')
  await expect(parallel([1], String, { concurrency: 0 })).rejects.toThrow('concurrency')
  const task = vi.fn(String)
  await expect(parallel([], task)).resolves.toEqual([])
  const reason = new Error('pre-aborted')
  await expect(parallel([1], task, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason)
  expect(task).not.toHaveBeenCalled()
})
