import {
  hostObservers,
  isObservation,
  isObserverOperation,
  workerObservers,
  type Observation,
  type ObserverOperation,
} from './observers.js'
import type { Transport } from '@threadlyjs/scheduler'
import { documentId } from './proxy/protocol.js'
import type { SyncRequest, Value } from './protocol.js'

const eventFrame = 'threadly.browser.event@1'
const eventAck = 'threadly.browser.event.ack@1'
const types = [
  'click',
  'mousedown',
  'mouseup',
  'contextmenu',
  'visibilitychange',
  'load',
  'pagehide',
  'beforeunload',
  'pageshow',
  'DOMContentLoaded',
  'readystatechange',
  'resize',
  'focus',
  'blur',
  'online',
  'offline',
  'input',
  'change',
  'keydown',
  'scroll',
] as const
const maxInFlight = 64
const maxListeners = 64
const maxSubscriptions = 64

type Target = 'window' | 'document' | number
type Listener = (event: BrowserEvent) => void

/** Passive page event types available with the events grant. @experimental */
export type BrowserEventType = (typeof types)[number]

/** A read-only snapshot delivered asynchronously, without DOM references. @experimental */
export interface BrowserEvent {
  /** Event name from the subscription. */
  readonly type: BrowserEventType
  /** The subscribed page object or session-local numeric element ID. */
  readonly currentTarget: Target
  /** Original timestamp in milliseconds on the page's clock. */
  readonly timeStamp: number
  /** Whether the browser dispatched this event as a trusted event. */
  readonly isTrusted: boolean
  /** A worker cannot cancel the page's original event. */
  readonly cancelable: false
  /** Mouse position in CSS pixels from the viewport's left edge. */
  readonly clientX?: number
  /** Mouse position in CSS pixels from the viewport's top edge. */
  readonly clientY?: number
  /** Mouse button index for mouse events. */
  readonly button?: number
  /** Page visibility at the time of a visibility change. */
  readonly visibilityState?: 'hidden' | 'visible'
  /** Whether a page transition used the back-forward cache. */
  readonly persisted?: boolean
}

/** Bridge-owned subscriptions to page events. @experimental */
export interface BrowserEvents {
  /**
   * Register once per callback for future events. Up to 64 listeners per target and event type.
   * Each view supports 64 target and type pairs and 64 frames awaiting dispatch.
   * During overload only the latest scroll per target is retained. Other new events are dropped.
   * A thrown error propagates after the remaining listeners run.
   * beforeunload observers cannot cancel navigation and may affect back-forward caching.
   * Delivery as the page closes is best effort.
   */
  addEventListener(type: BrowserEventType, listener: Listener): void

  /** Remove a callback by identity. Missing listeners are ignored. */
  removeEventListener(type: BrowserEventType, listener: Listener): void
}

export type EventOperation = ObserverOperation | Subscription

type Subscription = {
  kind: 'event'
  action: 'add' | 'remove'
  target: Target
  type: BrowserEventType
}

function isEventType(type: unknown): type is BrowserEventType {
  return types.some((name) => type === name)
}

function isElementId(target: unknown): target is number {
  return typeof target === 'number' && Number.isSafeInteger(target) && target >= 2
}

function isTarget(target: unknown): target is Target {
  return target === 'window' || target === 'document' || isElementId(target)
}

export function isEventOperation(input: unknown): input is EventOperation {
  if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'event') {
    return false
  }

  if (isObserverOperation(input)) return true

  return (
    'action' in input &&
    (input.action === 'add' || input.action === 'remove') &&
    'target' in input &&
    isTarget(input.target) &&
    'type' in input &&
    isEventType(input.type)
  )
}

function snapshot(page: Document, { type, target }: Subscription, event: Event): BrowserEvent {
  const base: BrowserEvent = {
    type,
    currentTarget: target,
    timeStamp: event.timeStamp,
    isTrusted: event.isTrusted,
    cancelable: false,
  }

  if (
    (type === 'click' || type === 'mousedown' || type === 'mouseup' || type === 'contextmenu') &&
    typeof MouseEvent !== 'undefined' &&
    event instanceof MouseEvent
  ) {
    return { ...base, clientX: event.clientX, clientY: event.clientY, button: event.button }
  }

  if (
    (type === 'pagehide' || type === 'pageshow') &&
    typeof PageTransitionEvent !== 'undefined' &&
    event instanceof PageTransitionEvent
  ) {
    return { ...base, persisted: event.persisted }
  }

  if (type === 'visibilitychange') return { ...base, visibilityState: page.visibilityState }

  return base
}

// Delivery receipts are independent of listener registration IDs. A callback can be removed
// and re-added while a previous event for the same target is still travelling to the worker.
function eventQueue(port: Transport) {
  const inFlight = new Map<number, string>()
  const scrolling = new Set<string>()
  const latest = new Map<string, { id: number; event: BrowserEvent | Observation }>()
  let sequence = 0

  function send(key: string, id: number, event: BrowserEvent | Observation) {
    const full = inFlight.size >= maxInFlight

    if (event.type === 'scroll' && (full || scrolling.has(key))) {
      latest.set(key, { id, event })
      return
    }

    // An animation frame is a one-shot registration. Dropping it would strand its callback.
    if (full && event.type === 'animation' && latest.size < 2 * maxInFlight) {
      latest.set(key, { id, event })
    }
    if (full) return

    const frame = ++sequence
    inFlight.set(frame, key)
    if (event.type === 'scroll') scrolling.add(key)

    try {
      port.post({ type: eventFrame, frame, id, event })
    } catch (error) {
      inFlight.delete(frame)
      scrolling.delete(key)
      throw error
    }
  }

  function acknowledge(frame: number) {
    const key = inFlight.get(frame)
    if (!key) return

    inFlight.delete(frame)
    scrolling.delete(key)

    for (const [target, pending] of latest) {
      if (scrolling.has(target)) continue

      latest.delete(target)
      send(target, pending.id, pending.event)
      break
    }
  }

  function wrap(transport: Transport): Transport {
    return {
      ...transport,
      listen(onMessage, onFailure) {
        return transport.listen((message) => {
          if (
            !message ||
            typeof message !== 'object' ||
            !('type' in message) ||
            message.type !== eventAck
          ) {
            return onMessage(message)
          }

          if (!('frame' in message) || !isRegistrationId(message.frame)) {
            return onFailure(new Error('Invalid browser event receipt'))
          }

          try {
            acknowledge(message.frame)
          } catch (error) {
            onFailure(error as Error)
          }
        }, onFailure)
      },
    }
  }

  function clear() {
    latest.clear()
    scrolling.clear()
    inFlight.clear()
  }

  return { send, wrap, clear, remove: (key: string) => latest.delete(key) }
}

export function hostEvents(
  page: Document,
  port: Transport,
  enabled: boolean,
  resolve?: (id: number) => EventTarget,
  encodeTarget?: (node: Node) => Value,
) {
  const queue = eventQueue(port)
  const observers = hostObservers(
    page,
    (id) => {
      if (id === documentId) return page
      return eventSource(id)
    },
    (node) => {
      if (!encodeTarget) throw new TypeError('Expected observer target encoder')
      return encodeTarget(node)
    },
    queue.send,
  )
  const subscriptions = new Map<string, { id: number; stop: () => void }>()
  let sequence = 0
  let closed = false

  function eventSource(target: Target): EventTarget {
    if (target === 'document') return page

    const source = target === 'window' ? page.defaultView : resolve?.(target)
    if (!source) throw new Error('Missing browser event target')

    return source
  }

  function execute(operation: EventOperation): Value {
    if (closed) throw new Error('Browser events are closed')
    if (!enabled) throw new Error('Browser events are disabled')
    if (!isEventOperation(operation)) throw new TypeError('Invalid event operation')
    if (isObserverOperation(operation)) {
      if (operation.action === 'disconnect') queue.remove('frame:' + operation.id)
      return observers.execute(operation)
    }

    const { target, type } = operation
    const key = target + ':' + type
    const current = subscriptions.get(key)

    if (operation.action === 'remove') {
      current?.stop()
      subscriptions.delete(key)
      queue.remove(key)
      return null
    }

    // Mark the newest callback eligible for each frame without adding a second page listener.
    if (current) {
      current.id = ++sequence
      return current.id
    }

    if (subscriptions.size >= maxSubscriptions) throw new RangeError('Too many event subscriptions')

    const source = eventSource(target)
    const forward = (event: Event) => {
      if (closed || subscriptions.get(key) !== subscription) return

      queue.send(key, subscription.id, snapshot(page, operation, event))
    }
    const subscription = {
      id: ++sequence,
      stop: () => source.removeEventListener(type, forward),
    }

    source.addEventListener(type, forward, { passive: true })
    subscriptions.set(key, subscription)

    return subscription.id
  }

  function clear() {
    if (closed) return

    closed = true
    queue.clear()
    const errors: unknown[] = []
    observers.clear(errors)

    for (const subscription of subscriptions.values()) {
      try {
        subscription.stop()
      } catch (error) {
        errors.push(error)
      }
    }

    subscriptions.clear()
    if (errors.length) throw new AggregateError(errors, 'Browser event cleanup failed')
  }

  return { execute, clear, wrap: queue.wrap }
}

function isSnapshot(input: unknown): input is BrowserEvent {
  if (!input || typeof input !== 'object') return false

  return (
    'type' in input &&
    isEventType(input.type) &&
    'currentTarget' in input &&
    isTarget(input.currentTarget) &&
    'cancelable' in input &&
    input.cancelable === false &&
    'isTrusted' in input &&
    typeof input.isTrusted === 'boolean' &&
    'timeStamp' in input &&
    typeof input.timeStamp === 'number'
  )
}

function isRegistrationId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

export function workerEvents(request: SyncRequest, release?: () => void) {
  const observers = workerObservers(request, releaseIfIdle)
  function releaseIfIdle() {
    if (!subscriptions.size && !observers.active()) release?.()
  }

  const subscriptions = new Map<string, { lastId: number; listeners: Map<Listener, number> }>()

  function eventsFor(target: Target): BrowserEvents {
    return {
      addEventListener(type, listener) {
        if (!isEventType(type) || typeof listener !== 'function') {
          throw new TypeError('Invalid browser event listener')
        }

        const key = target + ':' + type
        const listeners = subscriptions.get(key)?.listeners ?? new Map<Listener, number>()

        if (listeners.has(listener)) return
        if (listeners.size >= maxListeners) throw new RangeError('Too many event listeners')

        const id = request({ kind: 'event', action: 'add', target, type })
        if (!isRegistrationId(id)) throw new TypeError('Invalid event subscription')

        listeners.set(listener, id)
        subscriptions.set(key, { lastId: id, listeners })
      },

      removeEventListener(type, listener) {
        const key = target + ':' + type
        const current = subscriptions.get(key)

        if (!current?.listeners.has(listener)) return

        if (current.listeners.size === 1) {
          request({ kind: 'event', action: 'remove', target, type })
          subscriptions.delete(key)
        }

        current.listeners.delete(listener)
        releaseIfIdle()
      },
    }
  }

  function dispatch(id: number, event: BrowserEvent) {
    const current = subscriptions.get(event.currentTarget + ':' + event.type)
    if (!current || id > current.lastId) return

    Object.freeze(event)
    const errors: unknown[] = []

    // Map skips removed callbacks. New and re-added callbacks appear last, with newer IDs.
    for (const [listener, registeredAt] of current.listeners) {
      if (registeredAt > id) break

      try {
        listener(event)
      } catch (error) {
        errors.push(error)
      }
    }

    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'Browser event listeners failed')
  }

  function wrap(port: Transport, revoked?: Int32Array): Transport {
    return {
      ...port,
      listen(onMessage, onFailure) {
        return port.listen((message) => {
          if (
            !message ||
            typeof message !== 'object' ||
            !('type' in message) ||
            message.type !== eventFrame
          ) {
            return onMessage(message)
          }

          if (
            !('id' in message) ||
            !isRegistrationId(message.id) ||
            ('frame' in message && !isRegistrationId(message.frame)) ||
            !('event' in message) ||
            (!isSnapshot(message.event) && !isObservation(message.event))
          ) {
            return onFailure(new Error('Invalid browser event frame'))
          }

          try {
            if (revoked && Atomics.load(revoked, 0)) return
            if (isObservation(message.event)) observers.dispatch(message.id, message.event)
            else dispatch(message.id, message.event)
          } finally {
            if ('frame' in message) port.post({ type: eventAck, frame: message.frame })
          }
        }, onFailure)
      },
    }
  }

  function forTarget(id: number): BrowserEvents {
    if (!isElementId(id)) throw new TypeError('Invalid event target')

    return eventsFor(id)
  }

  return {
    dedicated: !release,
    clear() {
      subscriptions.clear()
      observers.clear()
    },
    window: {
      ...eventsFor('window'),
      requestAnimationFrame: observers.requestAnimationFrame,
      cancelAnimationFrame: observers.cancelAnimationFrame,
    },
    document: eventsFor('document'),
    observers: observers.observers,
    forTarget,
    wrap,
  }
}
