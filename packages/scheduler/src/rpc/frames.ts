const minBytes = 16 * 1024
const slotBytes = 1024 * 1024
const slots = 2
const words = 6
const headerBytes = slots * words * Int32Array.BYTES_PER_ELEMENT
const poolBytes = headerBytes + slots * slotBytes
const maxGeneration = 0x7fff_ffff
const idBase = 2 ** 32
const writtenByHost = 1
const writtenByWorker = 2

// The ABI includes the layout, byte order, codecs and fixed pool limits.
const endian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1 ? 'le' : 'be'
export const frameABI = `binary-1-${endian}`

enum State {
  Free,
  Writing,
  Ready,
  Reading,
  Consumed,
}

enum Codec {
  Buffer,
  Bytes,
}

type FrameRef = {
  session: number
  slot: number
  generation: number
  used: number
  codec: Codec
  pool?: SharedArrayBuffer
  wrapper?: FrameWrapper
}

type FrameWrapper = { template: object; path: readonly string[] }

/**
 * Select one binary leaf of a trusted RPC envelope, without mutating the original.
 * The native-cloneable template must preserve the envelope and have a null data
 * property at the leaf path (1–8 own string keys). Return undefined when replacing
 * that one leaf would not preserve the exact native clone, including aliases.
 * The callback must not execute user code or have side effects.
 * @experimental
 */
export type FrameAdapter = (
  input: unknown,
) => (FrameWrapper & { bytes: ArrayBuffer | Uint8Array }) | undefined

const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!
const resizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get
const typedArray = Object.getPrototypeOf(Uint8Array.prototype)
const viewBuffer = Object.getOwnPropertyDescriptor(typedArray, 'buffer')!.get!
const viewLength = Object.getOwnPropertyDescriptor(typedArray, 'byteLength')!.get!
const viewTag = Object.getOwnPropertyDescriptor(typedArray, Symbol.toStringTag)!.get!

function candidate(value: unknown) {
  if (!value || typeof value !== 'object') return
  const view = ArrayBuffer.isView(value)
  if (
    view &&
    (Object.getPrototypeOf(value) !== Uint8Array.prototype || viewTag.call(value) !== 'Uint8Array')
  ) {
    return
  }

  const buffer = view ? viewBuffer.call(value) : value
  let length: number
  try {
    // Use the intrinsic brand check before inspecting the prototype; a Proxy
    // must not gain an extra trap call on the native fallback path.
    length = arrayBufferLength.call(buffer)
  } catch {
    return
  }
  if (
    length < minBytes ||
    length > slotBytes ||
    Object.getPrototypeOf(buffer) !== ArrayBuffer.prototype ||
    resizable?.call(buffer) ||
    (view && viewLength.call(value) !== length)
  ) {
    return
  }

  return { bytes: new Uint8Array(buffer), codec: view ? Codec.Bytes : Codec.Buffer }
}

export function canShareFrames() {
  return typeof SharedArrayBuffer === 'function'
}

export function frameProbe() {
  const probe = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  Atomics.store(new Int32Array(probe), 0, writtenByHost)
  return probe
}

function fixedSharedBuffer(buffer: unknown, length: number): buffer is SharedArrayBuffer {
  return (
    canShareFrames() &&
    buffer instanceof SharedArrayBuffer &&
    !buffer.growable &&
    buffer.byteLength === length
  )
}

export function answerFrameProbe(probe: unknown) {
  return (
    fixedSharedBuffer(probe, Int32Array.BYTES_PER_ELEMENT) &&
    Atomics.compareExchange(new Int32Array(probe), 0, writtenByHost, writtenByWorker) ===
      writtenByHost
  )
}

export function frameProbeAnswered(probe: SharedArrayBuffer) {
  return Atomics.load(new Int32Array(probe), 0) === writtenByWorker
}

export function validFrameSession(value: unknown): value is number {
  return inRange(value, 1, Number.MAX_SAFE_INTEGER)
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function invalidFrame(): never {
  throw new TypeError('Invalid shared binary frame')
}

function restoreWrapper(wrapper: FrameWrapper, bytes: ArrayBuffer | Uint8Array): object {
  const { template, path } = wrapper
  if (!Array.isArray(path) || path.length < 1 || path.length > 8) return invalidFrame()
  let holder: unknown = template
  for (let i = 0; i < path.length; i++) {
    const key: unknown = path[i]
    if (!holder || typeof holder !== 'object' || typeof key !== 'string') return invalidFrame()
    const field = Object.getOwnPropertyDescriptor(holder, key)
    if (!field || !('value' in field) || !field.enumerable) return invalidFrame()
    if (i === path.length - 1) {
      if (field.value !== null || !field.writable) return invalidFrame()
      Object.defineProperty(holder, key, { value: bytes })
    }
    holder = field.value
  }
  return template
}

function mapPool(buffer: SharedArrayBuffer) {
  return { buffer, header: new Int32Array(buffer, 0, slots * words) }
}

function bytesAt(pool: ReturnType<typeof mapPool>, slot: number, used: number) {
  return new Uint8Array(pool.buffer, headerBytes + slot * slotBytes, used)
}

/** A disposable session with one sole writer and one sole reader per direction. */
export class SharedFrames {
  private outgoing?: ReturnType<typeof mapPool>
  private incoming?: ReturnType<typeof mapPool>

  constructor(
    readonly session: number,
    private adapter?: FrameAdapter,
  ) {}

  write(id: number, value: unknown): FrameRef | undefined {
    const direct = candidate(value)
    const wrapped = direct ? undefined : this.adapter?.(value)
    const data = direct ?? (wrapped && candidate(wrapped.bytes))
    if (!data) return

    let registration: SharedArrayBuffer | undefined
    if (!this.outgoing) {
      try {
        registration = new SharedArrayBuffer(poolBytes)
      } catch {
        return
      }
      this.outgoing = mapPool(registration)
    }

    const { header } = this.outgoing
    for (let slot = 0; slot < slots; slot++) {
      const offset = slot * words
      const state = Atomics.load(header, offset)
      if (state !== State.Free && state !== State.Consumed) continue
      const previous = Atomics.load(header, offset + 1)
      if (previous === maxGeneration) continue

      const generation = previous + 1
      const used = data.bytes.byteLength
      Atomics.store(header, offset, State.Writing)
      bytesAt(this.outgoing, slot, used).set(data.bytes)
      Atomics.store(header, offset + 1, generation)
      Atomics.store(header, offset + 2, used)
      Atomics.store(header, offset + 3, data.codec)
      Atomics.store(header, offset + 4, id % idBase)
      Atomics.store(header, offset + 5, Math.floor(id / idBase))
      Atomics.store(header, offset, State.Ready)

      return {
        session: this.session,
        slot,
        generation,
        used,
        codec: data.codec,
        ...(registration ? { pool: registration } : {}),
        ...(wrapped ? { wrapper: { template: wrapped.template, path: wrapped.path } } : {}),
      }
    }
  }

  read(id: number, value: unknown): object {
    if (!value || typeof value !== 'object') return invalidFrame()
    const { session, slot, generation, used, codec, pool, wrapper } = value as Partial<FrameRef>
    if (
      session !== this.session ||
      !inRange(slot, 0, slots - 1) ||
      !inRange(generation, 1, maxGeneration) ||
      !inRange(used, minBytes, slotBytes) ||
      (codec !== Codec.Buffer && codec !== Codec.Bytes)
    ) {
      return invalidFrame()
    }

    if (!this.incoming) {
      if (!fixedSharedBuffer(pool, poolBytes)) return invalidFrame()
      this.incoming = mapPool(pool)
    } else if (pool !== undefined) {
      return invalidFrame()
    }

    const { header } = this.incoming
    const offset = slot * words
    if (
      Atomics.load(header, offset) !== State.Ready ||
      Atomics.load(header, offset + 1) !== generation ||
      Atomics.load(header, offset + 2) !== used ||
      Atomics.load(header, offset + 3) !== codec ||
      Atomics.load(header, offset + 4) >>> 0 !== id % idBase ||
      Atomics.load(header, offset + 5) !== Math.floor(id / idBase) ||
      Atomics.compareExchange(header, offset, State.Ready, State.Reading) !== State.Ready
    ) {
      return invalidFrame()
    }

    // Returning credit is safe only after materializing a private copy.
    const copy = new Uint8Array(bytesAt(this.incoming, slot, used))
    const bytes = codec === Codec.Bytes ? copy : copy.buffer
    const result = wrapper === undefined ? bytes : restoreWrapper(wrapper, bytes)
    Atomics.store(header, offset, State.Consumed)
    return result
  }
}
