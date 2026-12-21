import type { Transport } from '@threadlyjs/scheduler'
import type { SyncRequest, Value } from './protocol.js'

const eventFrame = 'threadly.browser.event@1'
const types = ['click', 'visibilitychange', 'load', 'pagehide'] as const
const maxListeners = 64

type Target = 'window' | 'document'
type Listener = (event: BrowserEvent) => void

/** Page events available to a worker with host permission. @experimental */
export type BrowserEventType = (typeof types)[number]

/** A read-only snapshot delivered asynchronously, without DOM references. @experimental */
export interface BrowserEvent {
  /** Event name from the subscription. */
  readonly type: BrowserEventType
  /** The page object on which the listener was registered. */
  readonly currentTarget: Target
  /** Original timestamp in milliseconds on the page's clock. */
  readonly timeStamp: number
  /** Whether the browser dispatched this event as a trusted event. */
  readonly isTrusted: boolean
  /** A worker cannot cancel the page's original event. */
  readonly cancelable: false
  /** Click position in CSS pixels from the viewport's left edge. */
  readonly clientX?: number
  /** Click position in CSS pixels from the viewport's top edge. */
  readonly clientY?: number
  /** Mouse button index on click. */
  readonly button?: number
  /** Page visibility at the time of a visibility change. */
  readonly visibilityState?: 'hidden' | 'visible'
  /** Whether the page entered the back-forward cache on pagehide. */
  readonly persisted?: boolean
}

/** Session-owned subscriptions to page events. @experimental */
export interface BrowserEvents {
  /** Register once per callback. Up to 64 listeners per target and event type. */
  addEventListener(type: BrowserEventType, listener: Listener): void

  /** Remove a callback by identity. Missing listeners are ignored. */
  removeEventListener(type: BrowserEventType, listener: Listener): void
}

export type EventOperation = {
  kind: 'event'
  action: 'add' | 'remove'
  target: Target
  type: BrowserEventType
}

function isEventType(type: unknown): type is BrowserEventType {
  return types.some((name) => type === name)
}

export function isEventOperation(input: unknown): input is EventOperation {
  if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'event') {
    return false
  }

  return (
    'action' in input &&
    (input.action === 'add' || input.action === 'remove') &&
    'target' in input &&
    (input.target === 'window' || input.target === 'document') &&
    'type' in input &&
    isEventType(input.type)
  )
}

function snapshot(page: Document, { type, target }: EventOperation, event: Event): BrowserEvent {
  const base: BrowserEvent = {
    type,
    currentTarget: target,
    timeStamp: event.timeStamp,
    isTrusted: event.isTrusted,
    cancelable: false,
  }

  if (type === 'click' && typeof MouseEvent !== 'undefined' && event instanceof MouseEvent) {
    return { ...base, clientX: event.clientX, clientY: event.clientY, button: event.button }
  }

  if (
    type === 'pagehide' &&
    typeof PageTransitionEvent !== 'undefined' &&
    event instanceof PageTransitionEvent
  ) {
    return { ...base, persisted: event.persisted }
  }

  if (type === 'visibilitychange') return { ...base, visibilityState: page.visibilityState }

  return base
}

export function hostEvents(page: Document, port: Transport, enabled: boolean) {
  const subscriptions = new Map<string, { id: number; stop: () => void }>()
  let sequence = 0

  function execute(operation: EventOperation): Value {
    if (!enabled) throw new Error('Browser events are disabled')
    if (!isEventOperation(operation)) throw new TypeError('Invalid event operation')

    const { target, type } = operation
    const key = target + ':' + type
    const current = subscriptions.get(key)

    if (operation.action === 'remove') {
      current?.stop()
      subscriptions.delete(key)
      return null
    }

    if (current) return current.id

    const source: EventTarget | null = target === 'document' ? page : page.defaultView
    if (!source) throw new Error('Document has no window')

    const id = ++sequence
    const forward = (event: Event) => {
      port.post({ type: eventFrame, id, event: snapshot(page, operation, event) })
    }

    source.addEventListener(type, forward, { passive: true })
    subscriptions.set(key, { id, stop: () => source.removeEventListener(type, forward) })

    return id
  }

  function clear() {
    for (const subscription of subscriptions.values()) subscription.stop()
    subscriptions.clear()
  }

  return { execute, clear }
}

function isSnapshot(input: unknown): input is BrowserEvent {
  if (!input || typeof input !== 'object') return false

  return (
    'type' in input &&
    isEventType(input.type) &&
    'currentTarget' in input &&
    (input.currentTarget === 'document' || input.currentTarget === 'window') &&
    'cancelable' in input &&
    input.cancelable === false &&
    'isTrusted' in input &&
    typeof input.isTrusted === 'boolean' &&
    'timeStamp' in input &&
    typeof input.timeStamp === 'number'
  )
}

export function workerEvents(request: SyncRequest) {
  const subscriptions = new Map<string, { id: number; listeners: Set<Listener> }>()

  function eventsFor(target: Target): BrowserEvents {
    return {
      addEventListener(type, listener) {
        if (!isEventType(type) || typeof listener !== 'function') {
          throw new TypeError('Invalid browser event listener')
        }

        const key = target + ':' + type
        let current = subscriptions.get(key)

        if (!current) {
          const id = request({ kind: 'event', action: 'add', target, type })
          if (typeof id !== 'number') throw new TypeError('Invalid event subscription')

          current = { id, listeners: new Set() }
          subscriptions.set(key, current)
        }

        if (current.listeners.has(listener)) return
        if (current.listeners.size >= maxListeners) throw new RangeError('Too many event listeners')

        current.listeners.add(listener)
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
      },
    }
  }

  function dispatch(id: unknown, event: BrowserEvent) {
    const current = subscriptions.get(event.currentTarget + ':' + event.type)

    // A queued snapshot can outlive a subscription and arrive after re-registration.
    if (!current || current.id !== id) return

    Object.freeze(event)

    for (const listener of [...current.listeners]) {
      if (current.listeners.has(listener)) listener(event)
    }
  }

  function wrap(port: Transport): Transport {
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

          if (!('id' in message) || !('event' in message) || !isSnapshot(message.event)) {
            return onFailure(new Error('Invalid browser event frame'))
          }

          dispatch(message.id, message.event)
        }, onFailure)
      },
    }
  }

  return { window: eventsFor('window'), document: eventsFor('document'), wrap }
}
