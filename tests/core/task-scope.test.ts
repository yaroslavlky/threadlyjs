import { bindTask, pool, shutdown } from '@threadlyjs/core'
import { expect, test, vi } from 'vitest'

const worker = `
  import { expose } from '${import.meta.resolve('@threadlyjs/core')}'

  expose({
    inspect: (settings, handle) => (...args) => {
      if (args[0] === 'fail') throw new Error('Remote failure')
      if (args[0] === 'wait') {
        Atomics.store(args[1], 0, 1)
        return new Promise(() => {})
      }

      return [settings.label, handle.id, ...args]
    },
  })
`

const source = new URL('data:text/javascript,' + encodeURIComponent(worker))

function scopedTask() {
  let nextId = 0
  const disposed: number[] = []
  const acquire = vi.fn(() => {
    const id = ++nextId

    return {
      handle: { id },
      dispose() {
        disposed.push(id)
      },
    }
  })

  const settings = { label: 'captured' }
  const task = bindTask(source, 'inspect', [settings], acquire)
  settings.label = 'changed'

  return { task, acquire, disposed }
}

test('each submission appends one fresh handle after the snapshotted captures', async () => {
  const { task, acquire, disposed } = scopedTask()
  const workers = pool({ size: 1 })

  try {
    expect(acquire).not.toHaveBeenCalled()

    await expect(task('first')).resolves.toEqual(['captured', 1, 'first'])
    expect(disposed).toEqual([1])

    await expect(workers.batch(task, [['a'], ['b']])).resolves.toEqual([
      ['captured', 2, 'a'],
      ['captured', 2, 'b'],
    ])
    expect(disposed).toEqual([1, 2])

    await expect(workers.run(task.entry, [])).resolves.toEqual(['captured', 3])
    expect(disposed).toEqual([1, 2, 3])
  } finally {
    await Promise.all([workers.close(), shutdown()])
  }
})

test('encoding and pool admission failures release the acquired scope', async () => {
  const { task, disposed } = scopedTask()
  const workers = pool({ size: 1 })
  const invalid = {
    get value() {
      throw new Error('Unexpected getter call')
    },
  }

  try {
    await expect(workers.run(task, [invalid])).rejects.toThrow('data properties')
    await expect(workers.batch(task, [[], [invalid]])).rejects.toThrow('data properties')
    expect(disposed).toEqual([1, 2])
  } finally {
    await workers.close()
  }

  await expect(workers.run(task, [])).rejects.toMatchObject({ code: 'POOL_CLOSED' })
  expect(disposed).toEqual([1, 2, 3])
})

test('a scope is disposed even if its own handle cannot be packed', async () => {
  const dispose = vi.fn()
  const handle = {
    get id() {
      throw new Error('Unexpected getter call')
    },
  }
  const task = bindTask(source, 'inspect', [], () => ({ handle, dispose }))
  const workers = pool({ size: 1 })

  try {
    await expect(workers.run(task, [])).rejects.toThrow('data properties')
    expect(dispose).toHaveBeenCalledTimes(1)

    await expect(workers.batch(task, [[]])).rejects.toThrow('data properties')
    expect(dispose).toHaveBeenCalledTimes(2)
  } finally {
    await workers.close()
  }
})

test('a remote failure disposes the batch scope once and leaves the next call independent', async () => {
  const { task, disposed } = scopedTask()
  const workers = pool({ size: 1 })

  try {
    await expect(workers.batch(task, [[], ['fail']])).rejects.toThrow('Remote failure')
    expect(disposed).toEqual([1])

    await expect(workers.run(task, [])).resolves.toEqual(['captured', 2])
    expect(disposed).toEqual([1, 2])
  } finally {
    await workers.close()
  }
})

test('a queued timeout and an active abort release only their own scopes', async () => {
  const { task, disposed } = scopedTask()
  const workers = pool({ size: 1, maxQueue: 1 })
  const controller = new AbortController()
  const started = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))

  try {
    const active = workers.run(task, ['wait', started], { signal: controller.signal })
    void active.catch(() => {})
    await expect.poll(() => Atomics.load(started, 0)).toBe(1)

    const queued = workers.batch(task, [[]], { timeoutMs: 25 })

    await expect(queued).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(disposed).toEqual([2])

    controller.abort()
    await expect(active).rejects.toMatchObject({ name: 'AbortError' })
    expect(disposed).toEqual([2, 1])
  } finally {
    await workers.close(0)
  }
})
