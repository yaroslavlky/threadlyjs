import { dataValue, fixedBufferLength, requireSharing } from '../layout.js'
import { waitForWord } from './wait.js'

const mutexMarker = 0x4d555431
const heldIndex = 1
const issuedIndex = 2
const mutexBytes = 3 * Int32Array.BYTES_PER_ELEMENT
const poisoned = -1
const maxOwner = 0x7fffffff

/** A cloneable reference to the shared lock and its owner-token counter. */
export interface MutexDescriptor {
  readonly kind: 'threadly:mutex'
  readonly version: 1
  /** Shared backing storage. Direct mutation can invalidate the layout. */
  readonly buffer: SharedArrayBuffer
}

/** Release the lock once. Calling it again after successful release has no effect. */
export type MutexRelease = (() => void) & {
  /** Token held by this acquisition. */
  readonly owner: number
}

/** A shared, non-reentrant lock. Acquisition order is unspecified. */
export interface Mutex {
  /** Reserve a token to identify this owner across lock attempts and detect recursion. */
  reserveOwner(): number
  /**
   * Wait asynchronously for exclusive ownership. A fresh token is issued by default.
   * Never acquire an anonymous lock again while holding it. Release in a finally block.
   * Rejects if the signal is aborted, the owner already holds the lock or the lock is poisoned.
   */
  lock(options?: {
    /** Abort the wait without releasing any existing owner. */
    signal?: AbortSignal
    /** Token obtained from this mutex with reserveOwner(). */
    owner?: number
  }): Promise<MutexRelease>
  /**
   * Permanently disable a lock held by this token and wake waiters.
   * Call only after confirming owner death. Returns false if the token no longer holds the lock.
   */
  poison(owner: number): boolean
}

/** A lock was poisoned after owner loss. The protected data may be inconsistent. */
export class MutexPoisonedError extends Error {
  /** Report an attempt to acquire or release a poisoned lock. */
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

/**
 * Create a shared lock for operations that must preserve a multi-field invariant.
 * All participants must acquire the same lock before accessing the protected fields.
 *
 * @example
 * ```ts
 * const guard = mutex()
 * const release = await guard.lock()
 * try {
 *   // Read or update the protected fields here.
 * } finally {
 *   release()
 * }
 * ```
 */
export function mutex(): Mutex {
  requireSharing()
  const words = new Int32Array(new SharedArrayBuffer(mutexBytes))
  words[0] = mutexMarker
  return wrapMutex(words)
}

/** Return the mutex descriptor, or undefined for an unrecognized handle. */
export function describeMutex(value: unknown): MutexDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return mutexes.get(value)
}

/** Validate a descriptor and open a handle to the same lock and owner tokens. */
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
