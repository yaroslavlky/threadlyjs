import type { Transport } from '@threadlyjs/scheduler'
import { expect, test, vi } from 'vitest'
import {
  hostEvents,
  isEventOperation,
  workerEvents,
  type BrowserEvent,
} from '../../experiments/browser/src/events.js'

function setup(enabled = true) {
  const view = new EventTarget()
  const page = Object.assign(new EventTarget(), { defaultView: view, visibilityState: 'hidden' })
  const frames: unknown[] = []
  const tasks: unknown[] = []
  const errors: Error[] = []
  let receive: (message: unknown) => void

  const port: Transport = {
    post(message) {
      frames.push(structuredClone(message))
    },

    listen(callback) {
      receive = callback
      return () => {}
    },

    async terminate() {},
  }

  const host = hostEvents(page as unknown as Document, port, enabled)
  const worker = workerEvents((operation) => {
    if (!isEventOperation(operation)) throw new TypeError('Expected event operation')

    return host.execute(operation)
  })

  worker.wrap(port).listen(
    (message) => tasks.push(message),
    (error) => errors.push(error),
  )

  return { view, page, host, worker, frames, tasks, errors, deliver: () => receive(frames.shift()) }
}

test('host requires explicit permission and an allowlisted action, target and type', () => {
  const { worker, frames, page } = setup(false)

  expect(() => worker.document.addEventListener('click', () => {})).toThrow('disabled')
  page.dispatchEvent(new Event('click'))
  expect(frames).toHaveLength(0)

  const operation = { kind: 'event', action: 'add', type: 'load', target: 'window' }

  expect(isEventOperation(operation)).toBe(true)
  expect(isEventOperation({ ...operation, type: 'keydown' })).toBe(false)
  expect(isEventOperation({ ...operation, target: 'body' })).toBe(false)
  expect(isEventOperation({ ...operation, action: 'dispatch' })).toBe(false)
})

test('one passive host subscription delivers frozen snapshots only to the selected target', () => {
  const { worker, frames, page, view, deliver, tasks } = setup()
  const first = vi.fn<(event: BrowserEvent) => void>()
  const second = vi.fn()

  worker.document.addEventListener('visibilitychange', first)
  worker.document.addEventListener('visibilitychange', first)
  worker.document.addEventListener('visibilitychange', second)

  view.dispatchEvent(new Event('visibilitychange'))
  const event = new Event('visibilitychange', { cancelable: true })
  page.dispatchEvent(event)
  page.visibilityState = 'visible'

  expect(first).not.toHaveBeenCalled()
  expect(frames).toHaveLength(1)

  deliver()

  expect(first).toHaveBeenCalledTimes(1)
  expect(first).toHaveBeenCalledWith({
    type: 'visibilitychange',
    currentTarget: 'document',
    cancelable: false,
    isTrusted: false,
    timeStamp: event.timeStamp,
    visibilityState: 'hidden',
  })
  expect(Object.isFrozen(first.mock.calls[0]![0])).toBe(true)
  expect(second).toHaveBeenCalledTimes(1)
  expect(tasks).toEqual([])

  worker.document.removeEventListener('visibilitychange', first)
  page.dispatchEvent(new Event('visibilitychange'))
  deliver()

  expect(first).toHaveBeenCalledTimes(1)
  expect(second).toHaveBeenCalledTimes(2)
})

test('removing the final callback drops queued events even after re-registration', () => {
  const { view, page, host, worker, frames, deliver } = setup()
  const callback = vi.fn()

  worker.window.addEventListener('load', callback)
  view.dispatchEvent(new Event('load'))
  worker.window.removeEventListener('load', callback)
  view.dispatchEvent(new Event('load'))

  expect(frames).toHaveLength(1)

  worker.window.addEventListener('load', callback)
  deliver()

  expect(callback).not.toHaveBeenCalled()

  worker.document.addEventListener('click', callback)
  host.clear()
  host.clear()
  page.dispatchEvent(new Event('click'))
  view.dispatchEvent(new Event('load'))

  expect(frames).toHaveLength(0)
})

test('bounded listener sets ignore duplicates and free capacity on removal', () => {
  const { worker } = setup()
  const first = () => {}
  worker.window.addEventListener('pagehide', first)

  for (let i = 1; i < 64; i++) worker.window.addEventListener('pagehide', () => {})

  expect(() => worker.window.addEventListener('pagehide', first)).not.toThrow()
  expect(() => worker.window.addEventListener('pagehide', () => {})).toThrow(RangeError)

  worker.window.removeEventListener('pagehide', first)

  expect(() => worker.window.addEventListener('pagehide', () => {})).not.toThrow()
})

test('event frames are independent of scheduler messages', () => {
  const { tasks, errors, frames, deliver, worker, view } = setup()
  const task = { type: 'run', key: 'example' }

  frames.push(task)
  deliver()

  expect(tasks).toEqual([task])

  worker.window.addEventListener('load', () => {})
  view.dispatchEvent(new Event('load'))
  Object.assign(frames[0] as object, { event: null })
  deliver()

  expect(tasks).toEqual([task])
  expect(errors[0]?.message).toContain('Invalid browser event frame')
})
