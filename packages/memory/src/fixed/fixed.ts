import { dataValue, fixedBufferLength, requireSharing } from '../layout.js'
import { makeNested, type Storage } from './accessors.js'
import {
  align,
  checkedSize,
  compileSchema,
  maxDataBytes,
  type Fixed,
  type FixedSchema,
  type RecordLayout,
} from './schema.js'

const marker = 0x46495831
const headerBytes = 16
const maxSchemaBytes = 65_536

/** Cloneable reference to a fixed layout, including its canonical schema. @experimental */
export interface FixedDescriptor {
  readonly kind: 'threadly:fixed'
  readonly version: 1
  /** Shared backing storage. Direct mutation can invalidate the layout. */
  readonly buffer: SharedArrayBuffer
  /** Canonical JSON that must match the metadata stored in the buffer. */
  readonly schema: string
}

interface FixedView {
  descriptor: FixedDescriptor
  words: Int32Array<SharedArrayBuffer>
}

const views = new WeakMap<object, FixedView>()

/**
 * Allocate a zero-initialized shared record with an immutable layout.
 * Numeric fields use aligned atomic slots. A UTF-8 write can fail if the
 * encoded text exceeds the field capacity or another writer holds the lock.
 * @experimental
 *
 * @example
 * ```ts
 * const record = fixed({
 *   label: { kind: 'utf8', bytes: 32 },
 *   samples: { kind: 'array', element: 'f32', length: 4 },
 * })
 * record.label = 'sample'
 * record.samples.set(0, 0.25)
 * ```
 */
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

/** Return the descriptor of a root fixed view, or undefined for any other value. @experimental */
export function describeFixed(value: unknown): FixedDescriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return views.get(value)?.descriptor
}

export function fixedVersionWords(value: object): Int32Array<SharedArrayBuffer> | undefined {
  return views.get(value)?.words
}

/** Validate the schema and buffer layout before opening a local view of shared storage. @experimental */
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
  if (dataValue(descriptor, 'schema') !== raw) {
    throw new TypeError('Fixed schema does not match buffer')
  }

  const { layout, schema } = compileSchema(JSON.parse(raw) as unknown)
  if (layout.bytes !== dataSize || raw !== JSON.stringify(schema)) {
    throw new TypeError('Invalid canonical fixed schema')
  }

  return wrapFixed(sharedBuffer, layout, offset, raw)
}

function wrapFixed(
  buffer: SharedArrayBuffer,
  layout: RecordLayout,
  offset: number,
  schema: string,
): object {
  const storage: Storage = {
    words: new Int32Array(buffer),
    int64Words: layout.alignment === 8 ? new BigInt64Array(buffer) : undefined,
    bytes: new Uint8Array(buffer),
    scratch: new DataView(new ArrayBuffer(8)),
  }
  const wrapper = makeNested(storage, layout, offset)
  const descriptor = Object.freeze({ kind: 'threadly:fixed', version: 1, buffer, schema } as const)
  views.set(wrapper, { descriptor, words: storage.words })
  return wrapper
}
