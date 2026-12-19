import {
  dataValue,
  fixedBufferLength,
  isFieldName,
  isInt32,
  markChanged,
  requireSharing,
} from './layout.js'

const marker = 0x46495831
const headerBytes = 16
const maxDataBytes = 1_048_576
const maxSchemaBytes = 65_536
const maxTextBytes = 65_536
const maxArrayLength = 16_384
const maxDepth = 16
const maxNodes = 4_096
const maxVersion = 0x7fffffff
const maxInt64 = (1n << 63n) - 1n
const minInt64 = -(1n << 63n)

type ScalarTag = 'bool' | 'i32' | 'f32' | 'f64' | 'i64'
type ScalarSchema = ScalarTag | { readonly kind: 'utf8'; readonly bytes: number }
type ArraySchema = {
  readonly kind: 'array'
  readonly length: number
  readonly element: FixedSchema | ScalarSchema | ArraySchema
}
export type FixedSchema = { readonly [name: string]: FixedSchema | ScalarSchema | ArraySchema }

type FixedLeafValue<S extends ScalarSchema> = S extends 'bool'
  ? boolean
  : S extends 'i64'
    ? bigint
    : S extends ScalarTag
      ? number
      : string
type FixedRecord<S extends FixedSchema> = {
  -readonly [K in keyof S as S[K] extends ScalarSchema ? K : never]: S[K] extends ScalarSchema
    ? FixedLeafValue<S[K]>
    : never
} & {
  readonly [K in keyof S as S[K] extends ScalarSchema ? never : K]: FixedValue<S[K]>
}
type FixedArray<S extends ArraySchema['element']> = {
  readonly length: number
  get(index: number): FixedValue<S>
} & (S extends ScalarSchema ? { set(index: number, value: FixedLeafValue<S>): void } : object)
type FixedValue<S> = S extends ScalarSchema
  ? FixedLeafValue<S>
  : S extends ArraySchema
    ? FixedArray<S['element']>
    : S extends FixedSchema
      ? FixedRecord<S>
      : never

declare const fixedBrand: unique symbol
export type FixedBrand = { readonly [fixedBrand]: true }
export type Fixed<S extends FixedSchema> = FixedRecord<S> & FixedBrand

export interface FixedDescriptor {
  readonly kind: 'threadly:fixed'
  readonly version: 1
  readonly buffer: SharedArrayBuffer
  readonly schema: string
}

interface BaseLayout {
  bytes: number
  alignment: 4 | 8
}

interface ScalarLayout extends BaseLayout {
  kind: ScalarTag
}

interface TextLayout extends BaseLayout {
  kind: 'utf8'
  capacity: number
  stride: number
}

interface RecordLayout extends BaseLayout {
  kind: 'record'
  fields: readonly { name: string; offset: number; layout: Layout }[]
}

interface ArrayLayout extends BaseLayout {
  kind: 'array'
  length: number
  stride: number
  element: Layout
}

type LeafLayout = ScalarLayout | TextLayout
type Layout = LeafLayout | RecordLayout | ArrayLayout

interface FixedView {
  descriptor: FixedDescriptor
  words: Int32Array<SharedArrayBuffer>
}

interface Storage {
  words: Int32Array<SharedArrayBuffer>
  wide: BigInt64Array<SharedArrayBuffer> | undefined
  bytes: Uint8Array<SharedArrayBuffer>
  scratch: DataView<ArrayBuffer>
}

const views = new WeakMap<object, FixedView>()

function align(bytes: number, alignment: number): number {
  return Math.ceil(bytes / alignment) * alignment
}

function checkedSize(value: unknown, limit: number, message: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > limit) {
    throw new RangeError(message)
  }
  return value
}

function compileSchema(input: unknown): { layout: RecordLayout; schema: FixedSchema } {
  const ancestors = new Set<object>()
  let nodes = 0

  function compile(
    value: unknown,
    depth: number,
  ): {
    layout: Layout
    schema: FixedSchema | ArraySchema | ScalarSchema
  } {
    if (++nodes > maxNodes || depth > maxDepth) throw new RangeError('Fixed schema is too complex')
    if (value === 'bool' || value === 'i32' || value === 'f32') {
      return { layout: { kind: value, bytes: 4, alignment: 4 }, schema: value }
    }
    if (value === 'i64' || value === 'f64') {
      if (typeof BigInt64Array !== 'function')
        throw new Error('Fixed 64-bit fields require BigInt64Array')
      return { layout: { kind: value, bytes: 8, alignment: 8 }, schema: value }
    }
    if (typeof value !== 'object' || value === null)
      throw new TypeError('Invalid fixed schema node')
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Expected a plain fixed schema node')
    }
    if (ancestors.has(value)) throw new TypeError('Fixed schema cannot contain cycles')
    ancestors.add(value)
    try {
      const keys = Reflect.ownKeys(value)
      const kind = keys.includes('kind') ? dataValue(value, 'kind') : undefined
      if (kind === 'utf8') {
        if (keys.length !== 2) throw new TypeError('Unexpected UTF-8 schema property')
        const capacity = checkedSize(
          dataValue(value, 'bytes'),
          maxTextBytes,
          'Invalid UTF-8 capacity',
        )
        const stride = align(4 + capacity, 4)
        return {
          layout: { kind, capacity, stride, bytes: 8 + 2 * stride, alignment: 4 },
          schema: { kind, bytes: capacity },
        }
      }
      if (kind === 'array') {
        if (keys.length !== 3) throw new TypeError('Unexpected array schema property')
        const length = checkedSize(
          dataValue(value, 'length'),
          maxArrayLength,
          'Invalid array length',
        )
        const { layout: element, schema } = compile(dataValue(value, 'element'), depth + 1)
        const stride = align(element.bytes, element.alignment)
        const bytes = checkedSize(stride * length, maxDataBytes, 'Fixed layout is too large')
        return {
          layout: { kind, length, stride, element, bytes, alignment: element.alignment },
          schema: { kind, length, element: schema },
        }
      }

      checkedSize(keys.length, maxNodes, 'Invalid fixed record field count')
      const names = keys
        .map((key) => {
          if (!isFieldName(key) || key.length > 256) throw new TypeError('Invalid fixed field name')
          return key
        })
        .sort()
      const schema: Record<string, FixedSchema | ScalarSchema | ArraySchema> = Object.create(null)
      const fields: RecordLayout['fields'][number][] = []
      let bytes = 0
      let alignment: 4 | 8 = 4
      for (const name of names) {
        const field = compile(dataValue(value, name), depth + 1)
        const offset = align(bytes, field.layout.alignment)
        bytes = checkedSize(offset + field.layout.bytes, maxDataBytes, 'Fixed layout is too large')
        if (field.layout.alignment === 8) alignment = 8
        fields.push({ name, offset, layout: field.layout })
        schema[name] = field.schema
      }
      return {
        layout: { kind: 'record', fields, bytes: align(bytes, alignment), alignment },
        schema,
      }
    } finally {
      ancestors.delete(value)
    }
  }

  const { layout, schema } = compile(input, 0)
  if (layout.kind !== 'record') throw new TypeError('Expected a fixed record schema')
  return { layout, schema: schema as FixedSchema }
}

function readText(storage: Storage, layout: TextLayout, offset: number): string {
  const { words, bytes } = storage
  const versionIndex = offset / 4 + 1
  for (let attempt = 0; attempt < 4; attempt++) {
    const version = Atomics.load(words, versionIndex)
    if (version < 0) throw new TypeError('Invalid UTF-8 publication version')
    const start = offset + 8 + (version % 2) * layout.stride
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

function writeText(storage: Storage, layout: TextLayout, offset: number, value: unknown): void {
  if (typeof value !== 'string') throw new TypeError('Expected a string for a fixed UTF-8 field')
  if (value.length > layout.capacity) throw new RangeError('Fixed UTF-8 capacity exceeded')
  const encoded = new TextEncoder().encode(value)
  if (encoded.length > layout.capacity) throw new RangeError('Fixed UTF-8 capacity exceeded')
  if (new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(encoded) !== value) {
    throw new TypeError('Fixed UTF-8 field requires a well-formed string')
  }
  const { words, bytes } = storage
  const writerIndex = offset / 4
  if (Atomics.compareExchange(words, writerIndex, 0, 1) !== 0) {
    throw new Error('Fixed UTF-8 field already has a writer')
  }
  try {
    const version = Atomics.load(words, writerIndex + 1)
    if (version < 0 || version === maxVersion)
      throw new RangeError('UTF-8 publication version exhausted')
    const next = version + 1
    const start = offset + 8 + (next % 2) * layout.stride
    for (const [index, byte] of encoded.entries()) {
      Atomics.store(bytes, start + 4 + index, byte)
    }
    Atomics.store(words, start / 4, encoded.length)
    Atomics.store(words, writerIndex + 1, next)
  } finally {
    Atomics.store(words, writerIndex, 0)
  }
}

function readLeaf(
  storage: Storage,
  layout: LeafLayout,
  offset: number,
): number | bigint | boolean | string {
  const { words, wide, scratch } = storage
  switch (layout.kind) {
    case 'bool': {
      const encoded = Atomics.load(words, offset / 4)
      if (encoded !== 0 && encoded !== 1) throw new TypeError('Invalid fixed boolean encoding')
      return encoded === 1
    }
    case 'i32':
      return Atomics.load(words, offset / 4)
    case 'f32':
      scratch.setInt32(0, Atomics.load(words, offset / 4))
      return scratch.getFloat32(0)
    case 'f64':
      scratch.setBigInt64(0, Atomics.load(wide!, offset / 8))
      return scratch.getFloat64(0)
    case 'i64':
      return Atomics.load(wide!, offset / 8)
    case 'utf8':
      return readText(storage, layout, offset)
  }
}

function writeLeaf(storage: Storage, layout: LeafLayout, offset: number, value: unknown): void {
  const { words, wide, scratch } = storage
  switch (layout.kind) {
    case 'bool':
      if (typeof value !== 'boolean') throw new TypeError('Expected a fixed boolean value')
      Atomics.store(words, offset / 4, Number(value))
      break
    case 'i32':
      if (!isInt32(value)) throw new TypeError('Expected a fixed signed Int32 value')
      Atomics.store(words, offset / 4, value)
      break
    case 'f32':
      if (typeof value !== 'number') throw new TypeError('Expected a fixed Float32 value')
      scratch.setFloat32(0, value)
      Atomics.store(words, offset / 4, scratch.getInt32(0))
      break
    case 'f64':
      if (typeof value !== 'number') throw new TypeError('Expected a fixed Float64 value')
      scratch.setFloat64(0, value)
      Atomics.store(wide!, offset / 8, scratch.getBigInt64(0))
      break
    case 'i64':
      if (typeof value !== 'bigint' || value < minInt64 || value > maxInt64) {
        throw new TypeError('Expected a fixed signed Int64 value')
      }
      Atomics.store(wide!, offset / 8, value)
      break
    case 'utf8':
      writeText(storage, layout, offset, value)
      break
  }
  markChanged(words)
}

function makeNested(storage: Storage, layout: RecordLayout | ArrayLayout, base: number): object {
  if (layout.kind === 'record') {
    const wrapper: object = Object.create(null)
    for (const { name, offset, layout: field } of layout.fields) {
      const address = base + offset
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

function wrapFixed(
  buffer: SharedArrayBuffer,
  layout: RecordLayout,
  offset: number,
  schema: string,
): object {
  const storage: Storage = {
    words: new Int32Array(buffer),
    wide: layout.alignment === 8 ? new BigInt64Array(buffer) : undefined,
    bytes: new Uint8Array(buffer),
    scratch: new DataView(new ArrayBuffer(8)),
  }
  const wrapper = makeNested(storage, layout, offset)
  const descriptor = Object.freeze({ kind: 'threadly:fixed', version: 1, buffer, schema } as const)
  views.set(wrapper, { descriptor, words: storage.words })
  return wrapper
}

export function fixed<const S extends FixedSchema>(schema: S): Fixed<S> {
  requireSharing()
  const compiled = compileSchema(schema)
  const canonical = JSON.stringify(compiled.schema)
  const metadata = new TextEncoder().encode(canonical)
  checkedSize(metadata.byteLength, maxSchemaBytes, 'Fixed schema metadata is too large')
  const offset = align(headerBytes + metadata.byteLength, 8)
  const buffer = new SharedArrayBuffer(align(offset + compiled.layout.bytes, 8))
  new Int32Array(buffer).set([marker, metadata.byteLength, 0, compiled.layout.bytes])
  new Uint8Array(buffer, headerBytes, metadata.byteLength).set(metadata)
  return wrapFixed(buffer, compiled.layout, offset, canonical) as Fixed<S>
}

export function describeFixed(value: unknown): FixedDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return views.get(value)?.descriptor
}

export function fixedVersionWords(value: object): Int32Array<SharedArrayBuffer> | undefined {
  return views.get(value)?.words
}

export function restoreFixed(descriptor: FixedDescriptor): object {
  requireSharing()
  if (
    typeof descriptor !== 'object' ||
    descriptor === null ||
    dataValue(descriptor, 'kind') !== 'threadly:fixed' ||
    dataValue(descriptor, 'version') !== 1
  ) {
    throw new TypeError('Unsupported fixed descriptor format')
  }
  const buffer = dataValue(descriptor, 'buffer')
  const length = fixedBufferLength(buffer)
  if (
    length < headerBytes ||
    length % 8 !== 0 ||
    length > headerBytes + maxSchemaBytes + maxDataBytes
  ) {
    throw new RangeError('Invalid fixed buffer bounds')
  }
  const sharedBuffer = buffer as SharedArrayBuffer
  const header = new Int32Array(sharedBuffer, 0, headerBytes / 4)
  if (Atomics.load(header, 0) !== marker) throw new TypeError('Invalid fixed buffer marker')
  const metadataSize = checkedSize(
    Atomics.load(header, 1),
    maxSchemaBytes,
    'Invalid fixed metadata length',
  )
  const dataSize = checkedSize(Atomics.load(header, 3), maxDataBytes, 'Invalid fixed data length')
  const offset = align(headerBytes + metadataSize, 8)
  if (align(offset + dataSize, 8) !== length) throw new RangeError('Invalid fixed data bounds')
  const source = new Uint8Array(sharedBuffer, headerBytes, metadataSize)
  const copy = new Uint8Array(metadataSize)
  for (let index = 0; index < metadataSize; index++) copy[index] = Atomics.load(source, index)
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(copy)
  if (dataValue(descriptor, 'schema') !== raw)
    throw new TypeError('Fixed schema does not match buffer')
  const { layout, schema } = compileSchema(JSON.parse(raw) as unknown)
  if (layout.bytes !== dataSize || raw !== JSON.stringify(schema)) {
    throw new TypeError('Invalid canonical fixed schema')
  }
  return wrapFixed(sharedBuffer, layout, offset, raw)
}
