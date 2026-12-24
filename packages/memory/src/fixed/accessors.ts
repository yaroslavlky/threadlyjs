import { isInt32, markChanged } from '../layout.js'
import { publishText, readText } from '../text.js'
import {
  textHeaderBytes,
  type ArrayLayout,
  type LeafLayout,
  type RecordLayout,
  type TextLayout,
} from './schema.js'

const bytesPerWord = Int32Array.BYTES_PER_ELEMENT
const maxInt64 = (1n << 63n) - 1n
const minInt64 = -(1n << 63n)

export interface Storage {
  words: Int32Array<SharedArrayBuffer>
  int64Words: BigInt64Array<SharedArrayBuffer> | undefined
  bytes: Uint8Array<SharedArrayBuffer>
  scratch: DataView<ArrayBuffer>
}

const fixedSlots = new WeakMap<
  object,
  Map<string, { words: Int32Array<SharedArrayBuffer>; index: number }>
>()

export function fixedSlot(state: object, key: string) {
  return fixedSlots.get(state)?.get(key)
}

export function makeNested(
  storage: Storage,
  layout: RecordLayout | ArrayLayout,
  base: number,
): object {
  if (layout.kind === 'record') {
    const wrapper: object = Object.create(null)
    for (const { name, offset, layout: field } of layout.fields) {
      const address = base + offset
      if (field.kind === 'i32') {
        let slots = fixedSlots.get(wrapper)
        if (!slots) {
          slots = new Map()
          fixedSlots.set(wrapper, slots)
        }
        slots.set(name, { words: storage.words, index: address / bytesPerWord })
      }
      if (field.kind === 'record' || field.kind === 'array') {
        Object.defineProperty(wrapper, name, {
          enumerable: true,
          value: makeNested(storage, field, address),
        })
      } else {
        Object.defineProperty(wrapper, name, {
          enumerable: true,
          get: () => readLeaf(storage, field, address),
          set: (value: unknown) => writeLeaf(storage, field, address, value),
        })
      }
    }
    return Object.preventExtensions(wrapper)
  }

  const { element, length, stride } = layout
  const address = (index: number) => {
    if (!Number.isInteger(index) || index < 0 || index >= length) {
      throw new RangeError('Fixed array index out of bounds')
    }
    return base + index * stride
  }
  if (element.kind !== 'record' && element.kind !== 'array') {
    return Object.freeze({
      length,
      get: (index: number) => readLeaf(storage, element, address(index)),
      set: (index: number, value: unknown) => writeLeaf(storage, element, address(index), value),
    })
  }

  const cache = new Map<number, object>()
  return Object.freeze({
    length,
    get(index: number) {
      const offset = address(index)
      const found = cache.get(index)
      if (found) return found
      const entry = makeNested(storage, element, offset)
      cache.set(index, entry)
      return entry
    },
  })
}

function writeText(storage: Storage, layout: TextLayout, offset: number, value: unknown): void {
  if (typeof value !== 'string') throw new TypeError('Expected a string for a fixed UTF-8 field')
  if (value.length > layout.capacity) throw new RangeError('Fixed UTF-8 capacity exceeded')
  const encoded = new TextEncoder().encode(value)
  if (encoded.length > layout.capacity) throw new RangeError('Fixed UTF-8 capacity exceeded')
  if (new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(encoded) !== value) {
    throw new TypeError('Fixed UTF-8 field requires a well-formed string')
  }

  const { words } = storage
  const writerIndex = offset / bytesPerWord
  if (Atomics.compareExchange(words, writerIndex, 0, 1) !== 0) {
    throw new Error('Fixed UTF-8 field already has a writer')
  }
  try {
    publishText(storage, layout, offset + textHeaderBytes, writerIndex + 1, encoded)
  } finally {
    Atomics.store(words, writerIndex, 0)
  }
}

function readLeaf(
  storage: Storage,
  layout: LeafLayout,
  offset: number,
): number | bigint | boolean | string {
  const { words, int64Words, scratch } = storage
  switch (layout.kind) {
    case 'bool': {
      const encoded = Atomics.load(words, offset / bytesPerWord)
      if (encoded !== 0 && encoded !== 1) throw new TypeError('Invalid fixed boolean encoding')
      return encoded === 1
    }
    case 'i32':
      return Atomics.load(words, offset / bytesPerWord)
    case 'f32':
      scratch.setInt32(0, Atomics.load(words, offset / bytesPerWord))
      return scratch.getFloat32(0)
    case 'f64':
      scratch.setBigInt64(0, Atomics.load(int64Words!, offset / BigInt64Array.BYTES_PER_ELEMENT))
      return scratch.getFloat64(0)
    case 'i64':
      return Atomics.load(int64Words!, offset / BigInt64Array.BYTES_PER_ELEMENT)
    case 'utf8':
      return readText(storage, layout, offset + textHeaderBytes, offset / bytesPerWord + 1)
  }
}

function writeLeaf(storage: Storage, layout: LeafLayout, offset: number, value: unknown): void {
  const { words, int64Words, scratch } = storage
  switch (layout.kind) {
    case 'bool':
      if (typeof value !== 'boolean') throw new TypeError('Expected a fixed boolean value')
      Atomics.store(words, offset / bytesPerWord, Number(value))
      break
    case 'i32':
      if (!isInt32(value)) throw new TypeError('Expected a fixed signed Int32 value')
      Atomics.store(words, offset / bytesPerWord, value)
      break
    case 'f32':
      if (typeof value !== 'number') throw new TypeError('Expected a fixed Float32 value')
      scratch.setFloat32(0, value)
      Atomics.store(words, offset / bytesPerWord, scratch.getInt32(0))
      break
    case 'f64':
      if (typeof value !== 'number') throw new TypeError('Expected a fixed Float64 value')
      scratch.setFloat64(0, value)
      Atomics.store(int64Words!, offset / BigInt64Array.BYTES_PER_ELEMENT, scratch.getBigInt64(0))
      break
    case 'i64':
      if (typeof value !== 'bigint' || value < minInt64 || value > maxInt64) {
        throw new TypeError('Expected a fixed signed Int64 value')
      }
      Atomics.store(int64Words!, offset / BigInt64Array.BYTES_PER_ELEMENT, value)
      break
    case 'utf8':
      writeText(storage, layout, offset, value)
      break
  }
  markChanged(words)
}
