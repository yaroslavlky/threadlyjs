import { dataValue, fixedBufferLength, isFieldName, requireSharing } from '../layout.js'

export const marker = 0x54485231
export const headerWords = 4
export const observedIndex = 3
export const maxFields = 1_024
export const bytesPerWord = Int32Array.BYTES_PER_ELEMENT
const recordIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export type FieldTag = 'i32' | 'bool'
export type Field = readonly [name: string, tag: FieldTag]

/** Structured-clone representation of a shared record for trusted participants. */
export interface Descriptor {
  readonly kind: 'threadly:shared'
  readonly version: 1
  /** Record identity within a message. The same ID alone cannot establish buffer identity. */
  readonly id: string
  /** Shared backing storage. Direct mutation can invalidate the layout. */
  readonly buffer: SharedArrayBuffer
  /** Start of the record header in bytes. */
  readonly byteOffset: number
  /** Combined size of the header and field slots in bytes. */
  readonly byteLength: number
  /** Storage tags in slot order, sorted by field name. */
  readonly fields: readonly Field[]
}

export function freezeDescriptor(descriptor: Descriptor): Descriptor {
  for (const field of descriptor.fields) Object.freeze(field)
  Object.freeze(descriptor.fields)
  return Object.freeze(descriptor)
}

export function validateDescriptor(input: Descriptor): Descriptor {
  requireSharing()
  if (typeof input !== 'object' || input === null) throw new TypeError('Invalid shared descriptor')
  if (dataValue(input, 'kind') !== 'threadly:shared' || dataValue(input, 'version') !== 1) {
    throw new TypeError('Unsupported shared descriptor format')
  }

  const id = dataValue(input, 'id')
  if (typeof id !== 'string' || !recordIdPattern.test(id)) {
    throw new TypeError('Invalid shared record ID')
  }

  const buffer = dataValue(input, 'buffer')
  const bufferLength = fixedBufferLength(buffer)
  const byteOffset = dataValue(input, 'byteOffset')
  const byteLength = dataValue(input, 'byteLength')
  if (
    typeof byteOffset !== 'number' ||
    !Number.isSafeInteger(byteOffset) ||
    byteOffset < 0 ||
    byteOffset % (2 * bytesPerWord) !== 0 ||
    typeof byteLength !== 'number' ||
    !Number.isSafeInteger(byteLength) ||
    byteLength > bufferLength - byteOffset
  ) {
    throw new RangeError('Invalid shared record bounds')
  }

  const schema = dataValue(input, 'fields')
  if (
    !Array.isArray(schema) ||
    schema.length === 0 ||
    schema.length > maxFields ||
    byteLength !== (headerWords + schema.length) * bytesPerWord
  ) {
    throw new TypeError('Invalid shared record schema size')
  }

  const fields: Field[] = []
  let previous: string | undefined
  for (let index = 0; index < schema.length; index++) {
    const pair = dataValue(schema, index)
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new TypeError('Invalid shared field layout')
    }
    const name = dataValue(pair, 0)
    const tag = dataValue(pair, 1)
    if (
      !isFieldName(name) ||
      (previous !== undefined && name <= previous) ||
      (tag !== 'i32' && tag !== 'bool')
    ) {
      throw new TypeError('Invalid shared field layout')
    }
    previous = name
    fields.push([name, tag])
  }

  return freezeDescriptor({
    kind: 'threadly:shared',
    version: 1,
    id,
    buffer: buffer as SharedArrayBuffer,
    byteOffset,
    byteLength,
    fields,
  })
}
