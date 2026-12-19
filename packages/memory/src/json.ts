import { dataValue, fixedBufferLength, requireSharing, versionIndex } from './layout.js'
import { observeVersion } from './sync.js'
import { publishText, readText } from './text.js'

// Four words: format marker, capacity in bytes, publication version, writer lock.
const marker = 0x4a534e31
const writerIndex = 3
const headerBytes = 16
const defaultCapacity = 65_536

export interface JsonDescriptor {
  readonly kind: 'threadly:json'
  readonly version: 1
  readonly buffer: SharedArrayBuffer
}

export interface SharedJson<T> {
  read(): T
  write(value: T): void
  update(change: (draft: T) => void): void
  watch(changed: (version: number) => void): () => void
}

const descriptors = new WeakMap<object, JsonDescriptor>()

function slots(capacity: number) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 0x7fffffff) {
    throw new RangeError('Invalid shared JSON capacity')
  }
  return { capacity, stride: 4 + Math.ceil(capacity / 4) * 4 }
}

// Reject values that JSON.stringify would silently omit, coerce or invoke.
function validate(value: unknown, ancestors: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return
  if (typeof value !== 'object') throw new TypeError('Expected JSON data')
  if (ancestors.has(value)) throw new TypeError('Shared JSON cannot contain cycles')

  ancestors.add(value)

  const keys = Reflect.ownKeys(value)
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1) {
      throw new TypeError('Expected a dense JSON array without extra properties')
    }
    for (let i = 0; i < value.length; i++) validate(dataValue(value, i), ancestors)
  } else {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Expected a plain JSON object')
    }
    for (const key of keys) {
      if (typeof key !== 'string') throw new TypeError('Expected JSON string keys')
      validate(dataValue(value, key), ancestors)
    }
  }

  ancestors.delete(value)
}

function encode(value: unknown, capacity: number): Uint8Array {
  validate(value, new Set())
  const text = JSON.stringify(value)
  if (text.length > capacity) throw new RangeError('Shared JSON capacity exceeded')
  const encoded = new TextEncoder().encode(text)
  if (encoded.length > capacity) throw new RangeError('Shared JSON capacity exceeded')
  return encoded
}

function acquire(words: Int32Array<SharedArrayBuffer>, blocking: boolean): void {
  if (Atomics.compareExchange(words, writerIndex, 0, 1) === 0) return
  if (!blocking) throw new Error('Shared JSON already has a writer')

  // Termination may strand a writer. Never steal the lock from a slow worker.
  const deadline = performance.now() + 1_000
  do {
    const remaining = deadline - performance.now()
    if (remaining <= 0) throw new Error('Timed out waiting for a shared JSON writer')
    Atomics.wait(words, writerIndex, 1, remaining)
  } while (Atomics.compareExchange(words, writerIndex, 0, 1) !== 0)
}

function wrap<T>(
  buffer: SharedArrayBuffer,
  layout: ReturnType<typeof slots>,
  blocking: boolean,
): SharedJson<T> {
  const words = new Int32Array(buffer)
  const storage = { words, bytes: new Uint8Array(buffer) }
  const read = (): T => JSON.parse(readText(storage, layout, headerBytes, versionIndex)) as T
  let writing = false

  function commit(value: () => T) {
    if (writing) throw new Error('Shared JSON writes are not reentrant')

    acquire(words, blocking)
    writing = true
    try {
      const encoded = encode(value(), layout.capacity)
      publishText(storage, layout, headerBytes, versionIndex, encoded)
      Atomics.notify(words, versionIndex)
    } finally {
      writing = false
      Atomics.store(words, writerIndex, 0)
      Atomics.notify(words, writerIndex, 1)
    }
  }

  const handle: SharedJson<T> = {
    read,
    write(value) {
      commit(() => value)
    },

    update(change) {
      commit(() => {
        const draft = read()
        const result: unknown = change(draft)
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {})
          throw new TypeError('Shared JSON updates must be synchronous')
        }
        return draft
      })
    },

    watch(changed) {
      return observeVersion(words, versionIndex, changed)
    },
  }

  descriptors.set(handle, Object.freeze({ kind: 'threadly:json', version: 1, buffer }))
  return Object.freeze(handle)
}

export function json<T>(
  initial: T,
  { capacity = defaultCapacity }: { capacity?: number } = {},
): SharedJson<T> {
  requireSharing()
  const layout = slots(capacity)
  const encoded = encode(initial, capacity)
  const buffer = new SharedArrayBuffer(headerBytes + 2 * layout.stride)
  new Int32Array(buffer).set([marker, capacity, 0, 0, encoded.length])
  new Uint8Array(buffer, headerBytes + 4).set(encoded)
  return wrap<T>(buffer, layout, false)
}

export function describeJson(value: unknown): JsonDescriptor | undefined {
  if (!value || typeof value !== 'object') return undefined
  return descriptors.get(value)
}

export function restoreJson(
  descriptor: JsonDescriptor,
  { blocking = false }: { blocking?: boolean } = {},
): SharedJson<unknown> {
  requireSharing()
  if (
    !descriptor ||
    typeof descriptor !== 'object' ||
    dataValue(descriptor, 'kind') !== 'threadly:json' ||
    dataValue(descriptor, 'version') !== 1
  ) {
    throw new TypeError('Unsupported shared JSON descriptor format')
  }

  const buffer = dataValue(descriptor, 'buffer') as SharedArrayBuffer
  const size = fixedBufferLength(buffer)
  if (size < headerBytes) throw new RangeError('Invalid shared JSON buffer size')

  const words = new Int32Array(buffer, 0, 4)
  const version = Atomics.load(words, versionIndex)
  if (
    Atomics.load(words, 0) !== marker ||
    version < 0 ||
    ![0, 1].includes(Atomics.load(words, writerIndex))
  ) {
    throw new TypeError('Invalid shared JSON header')
  }

  const layout = slots(Atomics.load(words, 1))
  if (size !== headerBytes + 2 * layout.stride) {
    throw new RangeError('Invalid shared JSON buffer size')
  }

  const slot = headerBytes + (version % 2) * layout.stride
  const length = Atomics.load(new Int32Array(buffer, slot, 1), 0)
  if (length < 1 || length > layout.capacity) throw new RangeError('Invalid shared JSON length')

  return wrap(buffer, layout, blocking)
}
