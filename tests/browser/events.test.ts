import type { Transport } from '@threadlyjs/scheduler'
import { expect, test, vi } from 'vitest'
import {
  hostEvents,
  isEventOperation,
  workerEvents,
  type BrowserEvent,
} from '../../packages/browser/src/events.js'

function setup(enabled = true, resolve?: (id: number) => EventTarget) {
  const view = new EventTarget()
  const page = Object.assign(new EventTarget(), { defaultView: view, visibilityState: 'hidden' })
  const frames: unknown[] = []
  const tasks: unknown[] = []
  const errors: Error[] = []
  let receive: (message: unknown) => void
  let acknowledge!: (message: unknown) => void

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

  const host = hostEvents(page as unknown as Document, port, enabled, resolve)
  const worker = workerEvents((operation) => {
    if (!isEventOperation(operation)) throw new TypeError('Expected event operation')

    return host.execute(operation)
  })

  const failed = (error: Error) => errors.push(error)
  const task = (message: unknown) => tasks.push(message)
  const incoming = {
    ...port,
    listen(callback: (message: unknown) => void) {
      acknowledge = callback
      return () => {}
    },
  }

  host.wrap(incoming).listen(task, failed)
  worker.wrap({ ...port, post: acknowledge }).listen(task, failed)

  const deliver = () => receive(frames.shift())
  return { view, page, host, worker, frames, tasks, errors, deliver, acknowledge }
}

test('host requires explicit permission and an allowlisted action, target and type', () => {
  const { worker, frames, page } = setup(false)

  expect(() => worker.document.addEventListener('click', () => {})).toThrow('disabled')
  page.dispatchEvent(new Event('click'))
  expect(frames).toHaveLength(0)

  const operation = { kind: 'event', action: 'add', type: 'load', target: 'window' }

  expect(isEventOperation(operation)).toBe(true)
  expect(isEventOperation({ ...operation, type: 'arbitrary' })).toBe(false)
  expect(isEventOperation({ ...operation, target: 'body' })).toBe(false)
  expect(isEventOperation({ ...operation, action: 'dispatch' })).toBe(false)
})

test('element subscriptions require a valid reference and explicit permission', () => {
  const { worker } = setup()
  const operation = { kind: 'event', action: 'add', type: 'click' }

  for (const target of [-1, 0, 1, 2.5, 2 ** 53, NaN, '2']) {
    expect(isEventOperation({ ...operation, target })).toBe(false)
  }

  expect(() => worker.forTarget(1)).toThrow('Invalid event target')
  expect(() => worker.forTarget(2).addEventListener('click', vi.fn())).toThrow('Missing')
  expect(() => worker.window.addEventListener('keydown', vi.fn())).not.toThrow()

  const resolve = vi.fn(() => {
    throw new RangeError('Unknown reference')
  })

  const disabled = setup(false, resolve)
  expect(() => disabled.worker.forTarget(2).addEventListener('click', vi.fn())).toThrow('disabled')
  expect(resolve).not.toHaveBeenCalled()

  const enabled = setup(true, resolve)
  expect(() => enabled.worker.forTarget(2).addEventListener('click', vi.fn())).toThrow(
    'Unknown reference',
  )
  expect(resolve).toHaveBeenCalledExactlyOnceWith(2)
})

test('element subscriptions preserve callback identity and event ordering across targets', () => {
  const first = new EventTarget()
  const second = new EventTarget()
  const { host, worker, frames, deliver } = setup(true, (id) => (id === 2 ? first : second))
  const subscribe = vi.spyOn(first, 'addEventListener')
  const unsubscribe = vi.spyOn(first, 'removeEventListener')
  const callback = vi.fn<(event: BrowserEvent) => void>()

  worker.forTarget(2).addEventListener('click', callback)
  worker.forTarget(2).addEventListener('click', callback)
  worker.forTarget(3).addEventListener('click', callback)

  expect(subscribe).toHaveBeenCalledExactlyOnceWith('click', expect.any(Function), {
    passive: true,
  })

  first.dispatchEvent(new Event('click'))
  second.dispatchEvent(new Event('click'))
  worker.forTarget(2).removeEventListener('click', callback)
  worker.forTarget(2).addEventListener('click', callback)
  first.dispatchEvent(new Event('click'))

  expect(frames).toHaveLength(3)
  deliver()
  deliver()
  deliver()

  expect(callback.mock.calls.map(([event]) => event.currentTarget)).toEqual([3, 2])
  expect(Object.isFrozen(callback.mock.calls[0]![0])).toBe(true)

  host.clear()
  host.clear()
  first.dispatchEvent(new Event('click'))
  second.dispatchEvent(new Event('click'))

  expect(frames).toHaveLength(0)
  expect(unsubscribe).toHaveBeenCalledTimes(2)
  expect(() => worker.forTarget(3).addEventListener('change', callback)).toThrow('closed')
})

test.each(['input', 'change', 'keydown', 'scroll'] as const)(
  'proxy %s snapshots omit form values and keystrokes',
  (type) => {
    const element = new EventTarget()
    const { worker, deliver } = setup(true, () => element)
    const callback = vi.fn()

    worker.forTarget(2).addEventListener(type, callback)
    const event = Object.assign(new Event(type), { key: 'secret', value: 'secret' })
    element.dispatchEvent(event)
    deliver()

    expect(callback).toHaveBeenCalledExactlyOnceWith({
      type,
      currentTarget: 2,
      isTrusted: false,
      cancelable: false,
      timeStamp: event.timeStamp,
    })
  },
)

test('the session bounds active target and event pairs and frees them after removal', () => {
  const { worker } = setup(true, () => new EventTarget())
  const callback = vi.fn()

  for (let id = 2; id < 66; id++) worker.forTarget(id).addEventListener('click', callback)

  expect(() => worker.forTarget(2).addEventListener('click', vi.fn())).not.toThrow()
  expect(() => worker.window.addEventListener('load', callback)).toThrow(RangeError)

  worker.forTarget(3).removeEventListener('click', callback)
  expect(() => worker.window.addEventListener('load', callback)).not.toThrow()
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

test('changing listeners during dispatch skips removed callbacks and defers new registrations', () => {
  const { worker, page, deliver } = setup()
  const { addEventListener, removeEventListener } = worker.document
  const calls: string[] = []
  const removed = () => calls.push('removed')
  const repeated = () => calls.push('repeated')

  function change() {
    calls.push('change')
    removeEventListener('click', change)
    removeEventListener('click', removed)
    removeEventListener('click', repeated)
    addEventListener('click', repeated)
    addEventListener('click', () => calls.push('added'))
  }

  addEventListener('click', change)
  addEventListener('click', removed)
  addEventListener('click', repeated)
  addEventListener('click', () => calls.push('unchanged'))

  page.dispatchEvent(new Event('click'))
  deliver()
  expect(calls).toEqual(['change', 'unchanged'])

  page.dispatchEvent(new Event('click'))
  deliver()
  expect(calls).toEqual(['change', 'unchanged', 'unchanged', 'repeated', 'added'])
})

test('a later registration cannot receive events queued for an existing listener', () => {
  const { worker, view, frames, deliver } = setup()
  const first = vi.fn()
  const later = vi.fn()

  worker.window.addEventListener('load', first)
  view.dispatchEvent(new Event('load'))
  worker.window.addEventListener('load', later)
  view.dispatchEvent(new Event('load'))
  worker.window.removeEventListener('load', later)
  worker.window.addEventListener('load', later)
  view.dispatchEvent(new Event('load'))

  expect(frames).toHaveLength(3)
  deliver()
  deliver()
  expect(first).toHaveBeenCalledTimes(2)
  expect(later).not.toHaveBeenCalled()

  deliver()
  expect(first).toHaveBeenCalledTimes(3)
  expect(later).toHaveBeenCalledTimes(1)
})

test('a throwing listener does not prevent subsequent callbacks from running', () => {
  const { worker, view, deliver } = setup()
  const error = new Error('Listener failed')
  const next = vi.fn()

  worker.window.addEventListener('load', () => {
    throw error
  })
  worker.window.addEventListener('load', next)
  view.dispatchEvent(new Event('load'))

  expect(deliver).toThrow(error)
  expect(next).toHaveBeenCalledTimes(1)
})

test('multiple failures preserve their order and the final removal releases the page listener', () => {
  const { worker, page, frames, deliver } = setup()
  const failures = [new Error('First'), new Error('Second')]
  const subscribe = vi.spyOn(page, 'addEventListener')
  const unsubscribe = vi.spyOn(page, 'removeEventListener')

  for (const error of failures) {
    function fail() {
      worker.document.removeEventListener('click', fail)
      throw error
    }

    worker.document.addEventListener('click', fail)
  }

  page.dispatchEvent(new Event('click'))

  let failure: unknown
  try {
    deliver()
  } catch (error) {
    failure = error
  }

  expect(failure).toBeInstanceOf(AggregateError)
  expect(failure).toMatchObject({ errors: failures })
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(unsubscribe).toHaveBeenCalledTimes(1)

  page.dispatchEvent(new Event('click'))
  expect(frames).toHaveLength(0)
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

test('a burst is bounded and even a throwing listener returns its delivery credit', () => {
  const { worker, view, frames, deliver, acknowledge } = setup()
  const callback = vi.fn().mockImplementationOnce(() => {
    throw new Error('Listener failed')
  })
  worker.window.addEventListener('click', callback)

  for (let i = 0; i < 100; i++) view.dispatchEvent(new Event('click'))
  expect(frames).toHaveLength(64)

  expect(deliver).toThrow('Listener failed')
  acknowledge({ type: 'threadly.browser.event.ack@1', frame: 1 })
  view.dispatchEvent(new Event('click'))
  view.dispatchEvent(new Event('click'))

  expect(frames).toHaveLength(64)
  while (frames.length) deliver()

  expect(callback).toHaveBeenCalledTimes(65)
})

test('coalesces scroll per target and drops deferred events on removal and disposal', () => {
  const { worker, view, page, frames, deliver, host } = setup()
  const seen: number[] = []
  const listener = (event: BrowserEvent) => seen.push(event.timeStamp)
  worker.window.addEventListener('scroll', listener)
  worker.document.addEventListener('scroll', listener)

  for (const timeStamp of [1, 2, 3]) {
    const event = Object.defineProperty(new Event('scroll'), 'timeStamp', { value: timeStamp })
    view.dispatchEvent(event)
    page.dispatchEvent(event)
  }

  expect(frames).toHaveLength(2)
  worker.document.removeEventListener('scroll', listener)
  deliver()
  deliver()
  deliver()

  expect(seen).toEqual([1, 3])
  expect(frames).toHaveLength(0)

  view.dispatchEvent(new Event('scroll'))
  view.dispatchEvent(new Event('scroll'))
  host.clear()
  deliver()
  expect(frames).toHaveLength(0)
})

test('a scroll queued behind a full channel drains when a different target acknowledges', () => {
  const { worker, view, page, frames, deliver } = setup()
  const callback = vi.fn()
  worker.window.addEventListener('click', vi.fn())
  worker.document.addEventListener('scroll', callback)

  for (let i = 0; i < 64; i++) view.dispatchEvent(new Event('click'))
  page.dispatchEvent(new Event('scroll'))
  page.dispatchEvent(new Event('scroll'))
  expect(frames).toHaveLength(64)

  while (frames.length) deliver()
  expect(callback).toHaveBeenCalledOnce()
})

test('cleanup attempts every unsubscribe and silences a listener that failed to detach', () => {
  const { worker, view, page, frames, host } = setup()
  worker.window.addEventListener('click', vi.fn())
  worker.document.addEventListener('scroll', vi.fn())

  vi.spyOn(view, 'removeEventListener').mockImplementation(() => {
    throw new Error('Cannot detach')
  })
  const removed = vi.spyOn(page, 'removeEventListener')

  expect(host.clear).toThrow(AggregateError)
  host.clear()
  view.dispatchEvent(new Event('click'))
  page.dispatchEvent(new Event('scroll'))

  expect(removed).toHaveBeenCalledOnce()
  expect(frames).toHaveLength(0)
})

test('event frames are independent of scheduler messages', () => {
  const { tasks, errors, frames, deliver, worker, view, acknowledge } = setup()
  const task = { type: 'run', key: 'example' }

  frames.push(task)
  deliver()

  expect(tasks).toEqual([task])

  worker.window.addEventListener('load', () => {})
  view.dispatchEvent(new Event('load'))
  Object.assign(frames[0] as object, { event: null })
  deliver()

  view.dispatchEvent(new Event('load'))
  Object.assign(frames[0] as object, { id: NaN })
  deliver()

  expect(tasks).toEqual([task])
  expect(errors).toHaveLength(2)
  expect(errors[0]?.message).toContain('Invalid browser event frame')

  acknowledge({ type: 'threadly.browser.event.ack@1', frame: -1 })
  acknowledge(task)
  expect(errors[2]?.message).toContain('Invalid browser event receipt')
  expect(tasks).toEqual([task, task])
})

test('beforeunload snapshots cannot cancel navigation and disappear on disposal', () => {
  const { worker, host, view, frames, deliver } = setup()
  const callback = vi.fn()
  worker.window.addEventListener('beforeunload', callback)

  expect(view.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  deliver()
  expect(callback).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: 'beforeunload', cancelable: false }),
  )
  host.clear()
  view.dispatchEvent(new Event('beforeunload'))
  expect(frames).toHaveLength(0)
})

test('animation frames survive a burst and cancelled ones never fire', () => {
  const { worker, view, frames, deliver } = setup()
  const pending: FrameRequestCallback[] = []
  Object.assign(view, {
    requestAnimationFrame: (callback: FrameRequestCallback) => pending.push(callback),
    cancelAnimationFrame: vi.fn(),
  })
  const callback = vi.fn()

  worker.window.addEventListener('click', () => {})
  for (let i = 0; i < 64; i++) view.dispatchEvent(new Event('click'))
  const cancelled = worker.window.requestAnimationFrame(callback)
  worker.window.requestAnimationFrame(callback)
  pending[0]!(12)
  pending[1]!(13)
  worker.window.cancelAnimationFrame(cancelled)

  expect(frames).toHaveLength(64)
  while (frames.length) deliver()
  expect(callback).toHaveBeenCalledExactlyOnceWith(13)
})

test('finished animation frames count toward the limit until delivered or cancelled', () => {
  const { worker, view, deliver } = setup()
  const pending: FrameRequestCallback[] = []
  Object.assign(view, {
    requestAnimationFrame: (callback: FrameRequestCallback) => pending.push(callback),
    cancelAnimationFrame: vi.fn(),
  })

  for (let i = 0; i < 64; i++) {
    worker.window.requestAnimationFrame(() => {})
    pending[i]!(i)
  }
  expect(() => worker.window.requestAnimationFrame(() => {})).toThrow(/Too many/)
  deliver()
  expect(() => worker.window.requestAnimationFrame(() => {})).not.toThrow()
})

test('observer requests reject malformed options before calling the host', () => {
  const operation = {
    kind: 'event',
    action: 'observe',
    type: 'mutation',
    id: 0,
    target: 1,
    options: { childList: true },
  }
  expect(isEventOperation(operation)).toBe(true)
  expect(isEventOperation({ ...operation, type: 'unknown' })).toBe(false)
  expect(isEventOperation({ ...operation, id: -1 })).toBe(false)
  expect(isEventOperation({ ...operation, target: 0 })).toBe(false)
  expect(isEventOperation({ ...operation, options: { root: {} } })).toBe(false)
  expect(isEventOperation({ ...operation, options: { threshold: Array(1025).fill(0) } })).toBe(
    false,
  )

  const { host } = setup(false)
  expect(() => host.execute({ kind: 'event', action: 'frame' })).toThrow('disabled')
})
