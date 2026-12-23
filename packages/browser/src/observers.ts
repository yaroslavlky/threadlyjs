import type { SyncRequest, Value } from './protocol.js'
import { plain } from './proxy/protocol.js'

type ObserverType = 'mutation' | 'resize' | 'intersection'
const maxRegistrations = 64

type Options = MutationObserverInit &
  ResizeObserverOptions &
  Omit<IntersectionObserverInit, 'root'> & { root?: number }

export type ObserverOperation = { kind: 'event' } & (
  | { action: 'frame' }
  | { action: 'disconnect'; id: number }
  | { action: 'unobserve'; id: number; target: number }
  | { action: 'observe'; id: number; target: number; type: ObserverType; options: Options }
)

function positiveId(input: unknown): input is number {
  return typeof input === 'number' && Number.isSafeInteger(input) && input > 0
}

export function isObserverOperation(input: object): input is ObserverOperation {
  if (!('action' in input)) return false
  if (input.action === 'frame') return true
  if (!('id' in input) || !(positiveId(input.id) || input.id === 0)) return false
  if (input.action === 'disconnect') return input.id > 0
  if (!('target' in input) || !positiveId(input.target)) return false
  if (input.action === 'unobserve') return input.id > 0
  if (input.action !== 'observe' || !('type' in input) || !('options' in input)) return false

  const { options, type } = input
  if (type !== 'mutation' && type !== 'resize' && type !== 'intersection') return false
  if (!options || typeof options !== 'object' || !plain(options)) return false
  if ('root' in options && !positiveId(options.root)) return false

  // Native observer constructors validate the individual option values.
  return Object.values(options).every((value) =>
    Array.isArray(value)
      ? value.length <= 1024 &&
        value.every((item) => typeof item === 'string' || typeof item === 'number')
      : typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value === undefined,
  )
}

type Encode = (node: Node) => Value

function mutation(record: MutationRecord, encode: Encode) {
  function list(nodes: NodeList) {
    if (nodes.length > 1024) throw new RangeError('Browser mutation node limit exceeded')
    return Array.from(nodes, encode)
  }

  return {
    target: encode(record.target),
    type: record.type,
    attributeName: record.attributeName,
    attributeNamespace: record.attributeNamespace,
    oldValue: record.oldValue,
    nextSibling: record.nextSibling && encode(record.nextSibling),
    previousSibling: record.previousSibling && encode(record.previousSibling),
    addedNodes: list(record.addedNodes),
    removedNodes: list(record.removedNodes),
  }
}

function resize(entry: ResizeObserverEntry, encode: Encode) {
  const size = ({ inlineSize, blockSize }: ResizeObserverSize) => ({ inlineSize, blockSize })
  return {
    target: encode(entry.target),
    contentRect: entry.contentRect,
    borderBoxSize: entry.borderBoxSize.map(size),
    contentBoxSize: entry.contentBoxSize.map(size),
    devicePixelContentBoxSize: entry.devicePixelContentBoxSize?.map(size),
  }
}

function intersection(entry: IntersectionObserverEntry, encode: Encode) {
  return {
    target: encode(entry.target),
    time: entry.time,
    isIntersecting: entry.isIntersecting,
    intersectionRatio: entry.intersectionRatio,
    rootBounds: entry.rootBounds,
    boundingClientRect: entry.boundingClientRect,
    intersectionRect: entry.intersectionRect,
  }
}

type RecordSnapshot = ReturnType<typeof mutation | typeof resize | typeof intersection>
export type Observation =
  | { type: 'animation'; timeStamp: number }
  | { type: 'records'; records: RecordSnapshot[] }
  | { type: 'failure'; error: string }

export function isObservation(event: unknown): event is Observation {
  if (!event || typeof event !== 'object' || !('type' in event)) return false
  if (event.type === 'animation') return 'timeStamp' in event && typeof event.timeStamp === 'number'
  if (event.type === 'failure') return 'error' in event && typeof event.error === 'string'
  return (
    event.type === 'records' &&
    'records' in event &&
    Array.isArray(event.records) &&
    event.records.length <= 64 &&
    event.records.every((record) => record && typeof record === 'object' && 'target' in record)
  )
}

type Registration = {
  stop: () => void
  type?: ObserverType
  observe?: (node: Node, options: Options) => void
  unobserve?: (node: Element) => void
}

export function hostObservers(
  page: Document,
  resolve: (id: number) => EventTarget,
  encode: Encode,
  send: (key: string, id: number, event: Observation) => void,
) {
  const registrations = new Map<number, Registration>()
  let sequence = 0

  function node(id: number) {
    const target = resolve(id)
    if (!(target instanceof Node)) throw new TypeError('Expected a browser node')
    return target
  }

  function element(target: Node) {
    if (!(target instanceof Element)) throw new TypeError('Expected a browser element')
    return target
  }

  function create(id: number, type: ObserverType, options: Options): Registration {
    function deliver<T>(items: T[], snapshot: (item: T, encode: Encode) => RecordSnapshot) {
      if (!registrations.has(id)) return
      try {
        for (let i = 0; i < items.length; i += 64) {
          const records = items.slice(i, i + 64).map((item) => snapshot(item, encode))
          send('observer:' + id, id, { type: 'records', records })
        }
      } catch (error) {
        send('observer:' + id, id, {
          type: 'failure',
          error: error instanceof Error ? error.message : 'Observer failed',
        })
      }
    }

    if (type === 'mutation') {
      const observer = new MutationObserver((items) => deliver(items, mutation))
      return {
        type,
        observe: (target, options) => observer.observe(target, options),
        stop: () => observer.disconnect(),
      }
    }

    if (type === 'resize') {
      const observer = new ResizeObserver((items) => deliver(items, resize))
      return {
        type,
        observe: (target, options) => observer.observe(element(target), options),
        unobserve: (target) => observer.unobserve(target),
        stop: () => observer.disconnect(),
      }
    }

    const root = options.root ? node(options.root) : null
    if (root && !(root instanceof Element || root instanceof Document)) {
      throw new TypeError('Invalid intersection root')
    }
    const observer = new IntersectionObserver((items) => deliver(items, intersection), {
      ...options,
      root,
    })
    return {
      type,
      observe: (target) => observer.observe(element(target)),
      unobserve: (target) => observer.unobserve(target),
      stop: () => observer.disconnect(),
    }
  }

  function execute(operation: ObserverOperation) {
    if (operation.action === 'disconnect') {
      registrations.get(operation.id)?.stop()
      registrations.delete(operation.id)
      return null
    }
    if (operation.action === 'unobserve') {
      const registration = registrations.get(operation.id)
      if (!registration?.unobserve) throw new TypeError('Unknown observer')
      registration.unobserve(element(node(operation.target)))
      return null
    }

    if (operation.action === 'observe' && operation.id) {
      const current = registrations.get(operation.id)
      if (!current?.observe || current.type !== operation.type) {
        throw new TypeError('Unknown observer')
      }
      current.observe(node(operation.target), operation.options)
      return operation.id
    }

    if (registrations.size >= maxRegistrations) throw new RangeError('Too many browser observers')
    const id = ++sequence
    if (operation.action === 'frame') {
      const view = page.defaultView
      if (!view) throw new Error('Missing browser window')
      const handle = view.requestAnimationFrame((timeStamp) => {
        if (registrations.delete(id)) send('frame:' + id, id, { type: 'animation', timeStamp })
      })
      registrations.set(id, { stop: () => view.cancelAnimationFrame(handle) })
    } else {
      const registration = create(id, operation.type, operation.options)
      registration.observe!(node(operation.target), operation.options)
      registrations.set(id, registration)
    }

    return id
  }

  function clear(errors: unknown[]) {
    for (const registration of registrations.values()) {
      try {
        registration.stop()
      } catch (error) {
        errors.push(error)
      }
    }
    registrations.clear()
  }

  return { execute, clear }
}

export function workerObservers(request: SyncRequest, releaseIfIdle: () => void) {
  const callbacks = new Map<number, (records: RecordSnapshot[]) => void>()
  const frames = new Map<number, { handle: number; callback: FrameRequestCallback }>()
  let handle = 0

  // The host can finish a frame while its delivery is still queued in a busy worker.
  function checkCapacity() {
    if (callbacks.size + frames.size >= maxRegistrations) {
      throw new RangeError('Too many browser observers')
    }
  }

  function dispatch(id: number, event: Observation) {
    if (event.type === 'animation') {
      const frame = frames.get(id)
      frames.delete(id)
      try {
        frame?.callback.call(undefined, event.timeStamp)
      } finally {
        releaseIfIdle()
      }
      return
    }

    const callback = callbacks.get(id)
    if (!callback) return
    if (event.type === 'failure') throw new Error(event.error)
    callback(event.records)
  }

  function requestAnimationFrame(callback: FrameRequestCallback) {
    if (typeof callback !== 'function') throw new TypeError('Expected a frame callback')
    checkCapacity()
    if (frames.size >= 64) throw new RangeError('Too many pending animation frames')
    const id = request({ kind: 'event', action: 'frame' })
    if (!positiveId(id)) throw new TypeError('Invalid animation frame ID')

    // A view can reopen its event port. Never recycle public handles when host IDs restart.
    frames.set(id, { handle: ++handle, callback })
    return handle
  }

  function cancelAnimationFrame(handle: number) {
    for (const [id, frame] of frames) {
      if (frame.handle !== handle) continue
      request({ kind: 'event', action: 'disconnect', id })
      frames.delete(id)
      releaseIfIdle()
      return
    }
  }

  function observers(
    ids: Pick<WeakMap<object, number>, 'get'>,
    decode: (value: Value) => unknown,
  ): Record<string, unknown> {
    function target(node: Node) {
      const id = ids.get(node)
      if (!id) throw new TypeError('Expected a node from this DOM bridge')
      return id
    }

    function restore(record: RecordSnapshot) {
      const target = decode(record.target)
      if (!('addedNodes' in record)) return { ...record, target }
      return {
        ...record,
        target,
        nextSibling: decode(record.nextSibling),
        previousSibling: decode(record.previousSibling),
        addedNodes: record.addedNodes.map(decode),
        removedNodes: record.removedNodes.map(decode),
      }
    }

    function constructor(type: ObserverType) {
      return class {
        #id = 0
        #targets = new Set<number>()
        #options: Options = {}
        #callback: (records: unknown[], observer: unknown) => void

        constructor(
          callback: (records: unknown[], observer: unknown) => void,
          options?: IntersectionObserverInit,
        ) {
          if (typeof callback !== 'function') throw new TypeError('Expected an observer callback')
          this.#callback = callback
          if (type === 'intersection' && options) {
            const { root, ...init } = options
            this.#options = root ? { ...init, root: target(root) } : init
          }
        }

        observe(node: Node, options: Options = {}) {
          if (!this.#id) checkCapacity()
          const targetId = target(node)
          const id = request({
            kind: 'event',
            action: 'observe',
            type,
            target: targetId,
            options: type === 'intersection' ? this.#options : options,
            id: this.#id,
          })
          if (!positiveId(id)) throw new TypeError('Invalid observer ID')
          this.#id = id
          if (type !== 'mutation') this.#targets.add(targetId)
          callbacks.set(id, (records) => this.#callback(records.map(restore), this))
        }

        unobserve(node: Node) {
          if (!this.#id) return
          const targetId = target(node)
          if (!this.#targets.has(targetId)) return
          if (this.#targets.size === 1) return this.disconnect()
          request({ kind: 'event', action: 'unobserve', target: targetId, id: this.#id })
          this.#targets.delete(targetId)
        }

        disconnect() {
          if (!this.#id) return
          request({ kind: 'event', action: 'disconnect', id: this.#id })
          callbacks.delete(this.#id)
          this.#targets.clear()
          this.#id = 0
          releaseIfIdle()
        }
      }
    }

    return {
      MutationObserver: constructor('mutation'),
      ResizeObserver: constructor('resize'),
      IntersectionObserver: constructor('intersection'),
    }
  }

  return {
    active: () => callbacks.size + frames.size > 0,
    clear() {
      callbacks.clear()
      frames.clear()
    },
    observers,
    dispatch,
    requestAnimationFrame,
    cancelAnimationFrame,
  }
}
