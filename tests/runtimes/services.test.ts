import { expect, test, vi } from 'vitest'
import { createTransport, registerWorkerService } from '../../packages/runtime/src/browser.js'

const type = 'threadly.service.test@1'

function setup() {
  const worker = Object.assign(new EventTarget(), { terminate: vi.fn() })
  const port = createTransport(() => worker as unknown as Worker)
  const receive = vi.fn()
  const fail = vi.fn()
  const send = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }))

  port.listen(receive, fail)
  port.listen(receive, fail)

  return { port, receive, fail, send }
}

test('services handle each worker event once and leave unrelated transport messages untouched', async () => {
  const { port, receive, fail, send } = setup()
  const handle = vi.fn()
  const stop = registerWorkerService(type, handle)

  try {
    expect(() => registerWorkerService('run', handle)).toThrow('Invalid worker service')
    expect(() => registerWorkerService(type, handle)).toThrow('already registered')

    send({ type })
    send({ type: 'result' })

    expect(handle).toHaveBeenCalledExactlyOnceWith({ type }, expect.any(AbortSignal))
    const signal = handle.mock.calls[0]![1] as AbortSignal
    expect(signal.aborted).toBe(false)
    expect(receive).toHaveBeenCalledTimes(2)
    expect(receive).toHaveBeenCalledWith({ type: 'result' })
    expect(fail).not.toHaveBeenCalled()

    stop()
    send({ type })
    expect(receive).toHaveBeenCalledTimes(4)
    await port.terminate()
    expect(signal.aborted).toBe(true)
  } finally {
    stop()
    await port.terminate()
  }
})

test('old cleanup cannot remove a new service and handler failures reach all listeners', async () => {
  const { port, receive, fail, send } = setup()
  const stop = registerWorkerService(type, vi.fn())
  stop()

  const failure = new Error('Rejected frame')
  const handler = vi.fn(() => {
    throw failure
  })
  const remove = registerWorkerService(type, handler)

  try {
    stop()
    send({ type })

    expect(handler).toHaveBeenCalledOnce()
    expect(receive).not.toHaveBeenCalled()
    expect(fail).toHaveBeenCalledTimes(2)
    expect(fail).toHaveBeenCalledWith(failure)
  } finally {
    remove()
    await port.terminate()
  }

  send({ type })
  expect(receive).not.toHaveBeenCalled()
})
