interface TextStorage {
  words: Int32Array<SharedArrayBuffer>
  bytes: Uint8Array<SharedArrayBuffer>
}

interface TextSlots {
  capacity: number
  stride: number
}

const maxVersion = 0x7fffffff

// The version selects one of two length-prefixed UTF-8 slots. Discard the
// copy if a writer could have reused its slot before the read finished.
export function readText(
  storage: TextStorage,
  layout: TextSlots,
  offset: number,
  versionIndex: number,
): string {
  const { words, bytes } = storage
  for (let attempt = 0; attempt < 4; attempt++) {
    const version = Atomics.load(words, versionIndex)
    if (version < 0) throw new TypeError('Invalid UTF-8 publication version')
    const start = offset + (version % 2) * layout.stride
    const length = Atomics.load(words, start / 4)
    if (length < 0 || length > layout.capacity) throw new TypeError('Invalid UTF-8 field length')
    const copy = new Uint8Array(length)
    for (let index = 0; index < length; index++) {
      copy[index] = Atomics.load(bytes, start + 4 + index)
    }
    if (Atomics.load(words, versionIndex) === version) {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(copy)
    }
  }
  throw new Error('UTF-8 field changed during consecutive reads')
}

// The caller holds the writer lock and has checked the encoded size.
export function publishText(
  storage: TextStorage,
  layout: TextSlots,
  offset: number,
  versionIndex: number,
  encoded: Uint8Array,
): void {
  const { words, bytes } = storage
  const version = Atomics.load(words, versionIndex)
  if (version < 0 || version === maxVersion) {
    throw new RangeError('UTF-8 publication version exhausted')
  }
  const next = version + 1
  const start = offset + (next % 2) * layout.stride
  for (const [index, byte] of encoded.entries()) {
    Atomics.store(bytes, start + 4 + index, byte)
  }
  Atomics.store(words, start / 4, encoded.length)
  Atomics.store(words, versionIndex, next)
}
