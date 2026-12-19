import { dataValue, fixedBufferLength, requireSharing } from './layout.js'

const waitIntervalMs = 25
const mutexMarker = 0x4d555431
const heldIndex = 1
const issuedIndex = 2
const mutexBytes = 3 * Int32Array.BYTES_PER_ELEMENT
const poisoned = -1
const maxOwner = 0x7fffffff

function waitForWord(
  words: Int32Array<SharedArrayBuffer>,
  index: number,
  expected: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted()
  const waiting =
    typeof Atomics.waitAsync === 'function'
      ? Atomics.waitAsync(words, index, expected, waitIntervalMs)
      : undefined
  if (waiting?.async === false || (!waiting && Atomics.load(words, index) !== expected)) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      cleanup()
      reject(signal?.reason)
    }
    const finish = () => {
      cleanup()
      resolve()
    }
    // Native waits do not keep a Node worker's event loop alive.
    const timer = setTimeout(finish, waitIntervalMs)
    signal?.addEventListener('abort', abort, { once: true })
    if (waiting) void waiting.value.then(finish)
  })
}

export function observeVersion(
  words: Int32Array<SharedArrayBuffer>,
  index: number,
  changed: (version: number) => void,
): () => void {
  if (typeof changed !== 'function') throw new TypeError('Expected a change listener')
  const stop = new AbortController()
  let observed = Atomics.load(words, index)
  const observe = async () => {
    try {
      while (!stop.signal.aborted) {
        const version = Atomics.load(words, index)
        if (version !== observed) {
          observed = version
          changed(version)
        }
        if (!stop.signal.aborted) await waitForWord(words, index, observed, stop.signal)
      }
    } catch (error) {
      if (!stop.signal.aborted || error !== stop.signal.reason) {
        queueMicrotask(() => {
          throw error
        })
      }
    }
  }
  void observe()
  return () => stop.abort()
}

export interface MutexDescriptor {
  readonly kind: 'threadly:mutex'
  readonly version: 1
  readonly buffer: SharedArrayBuffer
}

export type MutexRelease = (() => void) & { readonly owner: number }

export interface Mutex {
  reserveOwner(): number
  lock(options?: { signal?: AbortSignal; owner?: number }): Promise<MutexRelease>
  poison(owner: number): boolean
}

export class MutexPoisonedError extends Error {
  constructor() {
    super('Mutex is poisoned')
    this.name = 'MutexPoisonedError'
  }
}

const mutexes = new WeakMap<object, MutexDescriptor>()

function validateOwner(owner: number, words: Int32Array<SharedArrayBuffer>): void {
  if (!Number.isInteger(owner) || owner <= 0 || owner > Atomics.load(words, issuedIndex)) {
    throw new TypeError('Expected a reserved mutex owner token')
  }
}

function reserveOwner(words: Int32Array<SharedArrayBuffer>): number {
  for (;;) {
    const last = Atomics.load(words, issuedIndex)
    if (last === maxOwner) throw new RangeError('Mutex owner tokens exhausted')
    if (Atomics.compareExchange(words, issuedIndex, last, last + 1) === last) return last + 1
  }
}

function releaseFor(words: Int32Array<SharedArrayBuffer>, owner: number): MutexRelease {
  let released = false
  const release = () => {
    if (released) return
    const previous = Atomics.compareExchange(words, heldIndex, owner, 0)
    if (previous === poisoned) throw new MutexPoisonedError()
    if (previous !== owner) throw new Error('Mutex owner token is no longer held')
    released = true
    Atomics.notify(words, heldIndex, 1)
  }
  return Object.freeze(Object.assign(release, { owner }))
}

function wrapMutex(words: Int32Array<SharedArrayBuffer>): Mutex {
  const handle: Mutex = {
    reserveOwner() {
      return reserveOwner(words)
    },
    async lock({ signal, owner } = {}) {
      signal?.throwIfAborted()
      const token = owner ?? reserveOwner(words)
      validateOwner(token, words)
      for (;;) {
        signal?.throwIfAborted()
        const previous = Atomics.compareExchange(words, heldIndex, 0, token)
        if (previous === 0) return releaseFor(words, token)
        if (previous === poisoned) throw new MutexPoisonedError()
        if (previous === token) throw new Error('Mutex acquisition is not reentrant')
        await waitForWord(words, heldIndex, previous, signal)
      }
    },
    poison(owner) {
      validateOwner(owner, words)
      if (Atomics.compareExchange(words, heldIndex, owner, poisoned) !== owner) return false
      Atomics.notify(words, heldIndex)
      return true
    },
  }
  mutexes.set(handle, Object.freeze({ kind: 'threadly:mutex', version: 1, buffer: words.buffer }))
  return Object.freeze(handle)
}

export function mutex(): Mutex {
  requireSharing()
  const words = new Int32Array(new SharedArrayBuffer(mutexBytes))
  words[0] = mutexMarker
  return wrapMutex(words)
}

export function describeMutex(value: unknown): MutexDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return mutexes.get(value)
}

export function restoreMutex(descriptor: MutexDescriptor): Mutex {
  requireSharing()
  if (
    typeof descriptor !== 'object' ||
    descriptor === null ||
    dataValue(descriptor, 'kind') !== 'threadly:mutex' ||
    dataValue(descriptor, 'version') !== 1
  ) {
    throw new TypeError('Unsupported shared mutex descriptor format')
  }
  const buffer = dataValue(descriptor, 'buffer')
  if (fixedBufferLength(buffer) !== mutexBytes) {
    throw new TypeError('Expected a fixed shared mutex buffer')
  }
  const words = new Int32Array(buffer as SharedArrayBuffer)
  const owner = Atomics.load(words, heldIndex)
  const issued = Atomics.load(words, issuedIndex)
  if (Atomics.load(words, 0) !== mutexMarker || owner < poisoned || owner > issued || issued < 0) {
    throw new TypeError('Invalid shared mutex header')
  }
  return wrapMutex(words)
}
