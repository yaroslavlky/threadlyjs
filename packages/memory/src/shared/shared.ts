import { describeJson, json, type SharedJson } from '../json/json.js'
import { fixedVersionWords } from '../fixed/fixed.js'
import type { FixedBrand } from '../fixed/schema.js'
import {
  dataValue,
  isFieldName,
  isInt32,
  markChanged,
  requireSharing,
  versionIndex,
} from '../layout.js'
import { observeVersion } from '../synchronization/watch.js'
import {
  bytesPerWord,
  freezeDescriptor,
  headerWords,
  marker,
  maxFields,
  observedIndex,
  validateDescriptor,
  type Descriptor,
  type Field,
  type FieldTag,
} from './descriptor.js'

declare const sharedBrand: unique symbol
export type SharedBrand = { readonly [sharedBrand]: true }

type ReservedName = '__proto__' | 'constructor' | 'prototype'
export type FieldName<K> = K extends string | number ? `${K}` : never

type InitialValue<V> = [V] extends [number] ? number : [V] extends [boolean] ? boolean : never

type InitialFields<T> = {
  [K in keyof T]-?: K extends string | number
    ? FieldName<K> extends ReservedName
      ? never
      : InitialValue<T[K]>
    : never
}

/** A fixed set of mutable Int32 and boolean fields backed by shared memory. */
export type Shared<T> = {
  -readonly [K in keyof T as FieldName<K>]: T[K] extends number ? number : boolean
} & SharedBrand

interface RecordView {
  descriptor: Descriptor
  words: Int32Array<SharedArrayBuffer>
  fields: ReadonlyMap<string, { index: number; tag: FieldTag }>
}

export const records = new WeakMap<object, RecordView>()

/**
 * Create a shared record from 1–1,024 signed Int32 or boolean properties.
 * Individual loads and stores are atomic. Use {@link atomic} for concurrent
 * increments. Use `shared.json` to publish a whole JSON document instead.
 *
 * @example
 * ```ts
 * const state = shared({ count: 0, ready: false })
 * atomic.add(state, 'count', 1)
 * state.ready = true
 * ```
 */
export const shared = Object.assign(createShared, {
  /** Publish whole JSON snapshots with a fixed UTF-8 byte budget per snapshot. */
  json,
})

function createShared<const T extends object>(initial: T & InitialFields<T>): Shared<T> {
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

/** Return the shared record descriptor, or undefined for values created another way. */
export function describe(value: unknown): Descriptor | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return records.get(value)?.descriptor
}

/**
 * Subscribe to version changes on a shared record, fixed layout or JSON document.
 * Multiple writes can coalesce. A notification does not guarantee a consistent
 * snapshot across fields.
 * @returns A function that stops observation.
 *
 * @example
 * ```ts
 * const state = shared({ count: 0 })
 * const stop = watch(state, () => console.log(state.count))
 * try {
 *   await runJobs(state)
 * } finally {
 *   stop()
 * }
 * ```
 */
export function watch(
  state: SharedBrand | FixedBrand | SharedJson<unknown>,
  changed: (version: number) => void,
): () => void {
  if (describeJson(state)) return (state as SharedJson<unknown>).watch(changed)

  const record = records.get(state)
  const words = record?.words ?? fixedVersionWords(state)
  if (!words) throw new TypeError('Expected a branded shared record')

  // Set before sampling the version. A sticky flag needs no cleanup on worker death.
  if (record) Atomics.store(words, observedIndex, 1)
  return observeVersion(words, versionIndex, changed)
}

/** Validate a descriptor and return a new local view of the same shared bytes. */
export function restore(descriptor: Descriptor): object {
  return restoreWrapper(validateDescriptor(descriptor))
}

/**
 * Create a decoder for a single cloned message. Repeated descriptors for the
 * same record return one view. Conflicting descriptors with the same ID throw.
 * Use a fresh decoder for each message.
 */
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
        markChanged(words, observedIndex)
      },
    })
  }
  Object.preventExtensions(wrapper)
  records.set(wrapper, { descriptor, words, fields })
  return wrapper
}

function restoreWrapper(descriptor: Descriptor): object {
  const { buffer, byteOffset, byteLength, fields } = descriptor
  const words = new Int32Array(buffer, byteOffset, byteLength / bytesPerWord)
  if (
    Atomics.load(words, 0) !== marker ||
    Atomics.load(words, 1) !== fields.length ||
    ![0, 1].includes(Atomics.load(words, observedIndex))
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
