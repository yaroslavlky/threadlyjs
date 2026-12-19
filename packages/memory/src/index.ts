const marker = 0x54485231
const headerWords = 4
const versionIndex = 2
const maxFields = 1_024
const bytesPerWord = Int32Array.BYTES_PER_ELEMENT
const reservedNames = new Set(['__proto__', 'constructor', 'prototype'])
const recordIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

declare const sharedBrand: unique symbol
type SharedBrand = { readonly [sharedBrand]: true }
type ReservedName = '__proto__' | 'constructor' | 'prototype'
type FieldName<K> = K extends string | number ? `${K}` : never
type InitialFields<T> = {
  [K in keyof T]-?: K extends string | number
    ? FieldName<K> extends ReservedName
      ? never
      : [T[K]] extends [number]
        ? number
        : [T[K]] extends [boolean]
          ? boolean
          : never
    : never
}

export type Shared<T> = {
  -readonly [K in keyof T as FieldName<K>]: T[K] extends number ? number : boolean
} & SharedBrand

type NumericKey<T> = {
  [K in keyof T]: T[K] extends number ? FieldName<K> : never
}[keyof T]

type FieldTag = 'i32' | 'bool'
type Field = readonly [name: string, tag: FieldTag]

export interface Descriptor {
  readonly kind: 'threadly:shared'
  readonly version: 1
  readonly id: string
  readonly buffer: SharedArrayBuffer
  readonly byteOffset: number
  readonly byteLength: number
  readonly fields: readonly Field[]
}

interface RecordView {
  descriptor: Descriptor
  words: Int32Array<SharedArrayBuffer>
  fields: ReadonlyMap<string, { index: number; tag: FieldTag }>
}

const records = new WeakMap<object, RecordView>()

function requireSharing(): void {
  if (
    typeof SharedArrayBuffer !== 'function' ||
    globalThis.crossOriginIsolated === false ||
    typeof Atomics !== 'object'
  ) {
    throw new Error(
      'Shared memory requires SharedArrayBuffer, Atomics and browser cross-origin isolation',
    )
  }
}

function isFieldName(key: unknown): key is string {
  return typeof key === 'string' && !reservedNames.has(key)
}

function isInt32(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    !Object.is(value, -0) &&
    value >= -0x80000000 &&
    value <= 0x7fffffff
  )
}

function dataValue(record: object, key: PropertyKey): unknown {
  const property = Object.getOwnPropertyDescriptor(record, key)
  if (!property?.enumerable || !('value' in property)) {
    throw new TypeError(`Expected an own enumerable data property: ${String(key)}`)
  }
  return property.value as unknown
}

function freezeDescriptor(descriptor: Descriptor): Descriptor {
  for (const field of descriptor.fields) Object.freeze(field)
  Object.freeze(descriptor.fields)
  return Object.freeze(descriptor)
}

function markChanged(words: Int32Array<SharedArrayBuffer>): void {
  Atomics.add(words, versionIndex, 1)
  Atomics.notify(words, versionIndex)
}

function createWrapper(descriptor: Descriptor, words: Int32Array<SharedArrayBuffer>): object {
  const wrapper: object = Object.create(null)
  const fields = new Map<string, { index: number; tag: FieldTag }>()
  for (const [offset, [name, tag]] of descriptor.fields.entries()) {
    const index = headerWords + offset
    fields.set(name, { index, tag })
    Object.defineProperty(wrapper, name, {
      enumerable: true,
      get() {
        const value = Atomics.load(words, index)
        if (tag === 'i32') return value
        if (value !== 0 && value !== 1) throw new TypeError(`Invalid boolean encoding: ${name}`)
        return value === 1
      },
      set(value: unknown) {
        if (!(tag === 'i32' ? isInt32(value) : typeof value === 'boolean')) {
          throw new TypeError(`Invalid ${tag} value for shared field: ${name}`)
        }
        Atomics.store(words, index, Number(value))
        markChanged(words)
      },
    })
  }
  Object.preventExtensions(wrapper)
  records.set(wrapper, { descriptor, words, fields })
  return wrapper
}

export function shared<const T extends object>(initial: T & InitialFields<T>): Shared<T> {
  requireSharing()
  if (typeof initial !== 'object' || initial === null) {
    throw new TypeError('Expected a plain shared record initializer')
  }
  const prototype: unknown = Object.getPrototypeOf(initial)
  if (prototype !== null && prototype !== Object.prototype) {
    throw new TypeError('Expected a plain shared record initializer')
  }
  const keys = Reflect.ownKeys(initial)
  if (keys.length === 0 || keys.length > maxFields) {
    throw new RangeError(`Shared records require between 1 and ${maxFields} fields`)
  }
  const fields: Field[] = []
  const values: number[] = []
  const names = keys
    .map((key) => {
      if (!isFieldName(key)) throw new TypeError(`Invalid shared field name: ${String(key)}`)
      return key
    })
    .sort()
  for (const name of names) {
    const value = dataValue(initial, name)
    if (typeof value === 'boolean') {
      fields.push([name, 'bool'])
      values.push(Number(value))
    } else if (isInt32(value)) {
      fields.push([name, 'i32'])
      values.push(value)
    } else {
      throw new TypeError(`Expected a signed Int32 or boolean for shared field: ${name}`)
    }
  }
  const byteLength = (headerWords + fields.length) * bytesPerWord
  const buffer = new SharedArrayBuffer(byteLength)
  const words = new Int32Array(buffer)
  words.set([marker, fields.length, 0, 0])
  words.set(values, headerWords)
  const descriptor = freezeDescriptor({
    kind: 'threadly:shared',
    version: 1,
    id: globalThis.crypto.randomUUID(),
    buffer,
    byteOffset: 0,
    byteLength,
    fields,
  })
  return createWrapper(descriptor, words) as Shared<T>
}

export function describe(value: unknown): Descriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return records.get(value)?.descriptor
}

function fixedBufferLength(buffer: unknown): number {
  const prototype = SharedArrayBuffer.prototype
  const length: unknown = Object.getOwnPropertyDescriptor(prototype, 'byteLength')?.get?.call(
    buffer,
  )
  if (
    typeof length !== 'number' ||
    Object.getOwnPropertyDescriptor(prototype, 'growable')?.get?.call(buffer) === true
  ) {
    throw new TypeError('Expected a fixed SharedArrayBuffer')
  }
  return length
}

function validateDescriptor(input: Descriptor): RecordView['descriptor'] {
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
    if (!Array.isArray(pair) || pair.length !== 2)
      throw new TypeError('Invalid shared field layout')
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

function restoreWrapper(descriptor: Descriptor): object {
  const { buffer, byteOffset, byteLength, fields } = descriptor
  const words = new Int32Array(buffer, byteOffset, byteLength / bytesPerWord)
  if (
    Atomics.load(words, 0) !== marker ||
    Atomics.load(words, 1) !== fields.length ||
    Atomics.load(words, 3) !== 0
  ) {
    throw new TypeError('Invalid shared record header')
  }
  for (const [offset, [name, tag]] of fields.entries()) {
    if (tag === 'bool') {
      const value = Atomics.load(words, headerWords + offset)
      if (value !== 0 && value !== 1) throw new TypeError(`Invalid boolean encoding: ${name}`)
    }
  }
  return createWrapper(descriptor, words)
}

export function restore(descriptor: Descriptor): object {
  return restoreWrapper(validateDescriptor(descriptor))
}

export function createRestorer(): (descriptor: Descriptor) => object {
  const aliases = new Map<string, { descriptor: Descriptor; wrapper: object }>()
  return (input) => {
    const descriptor = validateDescriptor(input)
    const existing = aliases.get(descriptor.id)
    if (existing) {
      const previous = existing.descriptor
      if (
        descriptor.buffer !== previous.buffer ||
        descriptor.byteOffset !== previous.byteOffset ||
        descriptor.byteLength !== previous.byteLength ||
        descriptor.fields.some(
          ([name, tag], index) =>
            name !== previous.fields[index]?.[0] || tag !== previous.fields[index]?.[1],
        )
      ) {
        throw new TypeError(`Conflicting shared record descriptor: ${descriptor.id}`)
      }
      return existing.wrapper
    }
    const wrapper = restoreWrapper(descriptor)
    aliases.set(descriptor.id, { descriptor, wrapper })
    return wrapper
  }
}

function update<T extends SharedBrand>(
  operation: 'add' | 'sub' | 'exchange',
  state: T,
  key: NumericKey<NoInfer<T>>,
  value: number,
): number {
  const record = records.get(state)
  if (!record) throw new TypeError('Expected a branded shared record')
  const field = typeof key === 'string' ? record.fields.get(key) : undefined
  if (field?.tag !== 'i32') throw new TypeError('Expected an Int32 shared field')
  if (!isInt32(value)) throw new TypeError('Expected a signed Int32 operand')
  const previous = Atomics[operation](record.words, field.index, value)
  markChanged(record.words)
  return previous
}

export const atomic = {
  add<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('add', state, key, value)
  },
  sub<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('sub', state, key, value)
  },
  exchange<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('exchange', state, key, value)
  },
}
