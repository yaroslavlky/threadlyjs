import { isFieldName } from '../layout.js'
import type { Ref } from './arena.js'
import { Tag, maxBigIntBits, type Primitive } from './value-layout.js'

const viewNames = [
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
  'Float16Array',
] as const

export type NumericView = Exclude<ArrayBufferView<ArrayBuffer>, DataView> &
  Iterable<number | bigint> & {
    readonly length: number
    [index: number]: number | bigint
    set(source: ArrayLike<number | bigint>, offset?: number): void
    keys(): IterableIterator<number>
    entries(): IterableIterator<[number, number | bigint]>
  }

interface ViewConstructor {
  readonly prototype: object
  readonly BYTES_PER_ELEMENT: number
  new (buffer: ArrayBuffer, offset: number, length: number): NumericView
  new (length: number): NumericView
}

const scope = globalThis as Partial<Record<(typeof viewNames)[number], ViewConstructor>>
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object
const viewType = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag)!.get!
const viewBuffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')!.get!
const viewOffset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')!.get!
const viewLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'length')!.get!
const bufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!
const bufferResizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get
const regexpSource = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')!.get!

export function viewConstructor(kind: number): ViewConstructor {
  const name = viewNames[kind]
  const constructor = name === undefined ? undefined : scope[name]
  if (!constructor) throw new TypeError('Unsupported shared graph typed view')
  return constructor
}

export type Lookup = (value: object) => Ref | undefined
export type Prepared = Primitive | PreparedNode
type Properties = [name: string, value: Prepared][]
export type PreparedNode =
  | { tag: 'reference'; ref: Ref }
  | { tag: typeof Tag.Record; fields: Properties }
  | { tag: typeof Tag.Array; length: number; fields: Properties }
  | { tag: typeof Tag.Map; entries: [Prepared, Prepared][] }
  | { tag: typeof Tag.Set; entries: Prepared[] }
  | { tag: typeof Tag.Date; time: number }
  | { tag: typeof Tag.RegExp; source: string; flags: string }
  | { tag: typeof Tag.Buffer; bytes: Uint8Array<ArrayBuffer> }
  | { tag: typeof Tag.View; store: PreparedNode; kind: number; offset: number; length: number }

interface Path {
  key: string
  parent?: Path
}

function unsupported(path: Path, reason: string): never {
  const parts: string[] = []
  for (let segment: Path | undefined = path; segment; segment = segment.parent) {
    parts.push(segment.key)
  }
  throw new TypeError(`Unsupported shared graph value at ${parts.reverse().join('')}: ${reason}`)
}

function dataDescriptor(value: object, key: PropertyKey, path: Path): PropertyDescriptor {
  const property = Object.getOwnPropertyDescriptor(value, key)
  if (!property || !('value' in property)) unsupported(path, 'expected a data property')
  return property
}

function ordinaryDescriptor(value: object, key: PropertyKey, path: Path): unknown {
  const property = dataDescriptor(value, key, path)
  if (!property.enumerable || !property.writable || !property.configurable) {
    unsupported(path, 'nonstandard property descriptor')
  }
  return property.value as unknown
}

function noOwnProperties(value: object, path: Path): void {
  if (Reflect.ownKeys(value).length !== 0) unsupported(path, 'unexpected own properties')
}

function makeBuffer(value: object, path: Path): Uint8Array<ArrayBuffer> {
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bufferLength.call(value)
    bytes = new Uint8Array(value as ArrayBuffer)
  } catch {
    return unsupported(path, 'expected an attached ArrayBuffer')
  }
  if (bufferResizable?.call(value) === true) unsupported(path, 'resizable ArrayBuffer')
  return bytes.slice()
}

/** Inspect and copy caller-owned data before taking the arena gate. */
export function prepareValues(lookup: Lookup, values: readonly unknown[]): Prepared[] {
  const seen = new WeakMap<object, PreparedNode>()
  const pending: (() => void)[] = []
  function prepare(value: unknown, path: Path): Prepared {
    if (value === null || value === undefined) return value
    switch (typeof value) {
      case 'boolean':
      case 'number':
      case 'string':
        return value
      case 'bigint':
        if (
          BigInt.asUintN(maxBigIntBits, value < 0n ? -value : value) !==
          (value < 0n ? -value : value)
        ) {
          unsupported(path, 'BigInt exceeds the size limit')
        }
        return value
      case 'object': {
        const previous = seen.get(value)
        if (previous) return previous
        const ref = lookup(value)
        const prepared = ref ? { tag: 'reference' as const, ref } : prepareObject(value, path)
        seen.set(value, prepared)
        return prepared
      }
      default:
        return unsupported(path, typeof value)
    }
  }

  function prepareFields(value: object, path: Path, fields: Properties, array: boolean): void {
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === 'length') continue
      const child: Path = { key: `[${JSON.stringify(String(key))}]`, parent: path }
      if (!isFieldName(key) || typeof key !== 'string') unsupported(child, 'invalid property name')
      fields.push([key, prepare(ordinaryDescriptor(value, key, child), child)])
    }
  }

  function prepareObject(value: object, path: Path): PreparedNode {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) {
      const fields: Properties = []
      pending.push(() => prepareFields(value, path, fields, false))
      return { tag: Tag.Record, fields }
    }
    if (prototype === Array.prototype && Array.isArray(value)) {
      const property = dataDescriptor(value, 'length', path)
      if (!property.writable || property.enumerable || property.configurable) {
        unsupported(path, 'nonstandard array length descriptor')
      }
      const fields: Properties = []
      pending.push(() => prepareFields(value, path, fields, true))
      return { tag: Tag.Array, length: property.value as number, fields }
    }
    if (prototype === Map.prototype) {
      noOwnProperties(value, path)
      const entries: [Prepared, Prepared][] = []
      pending.push(() => {
        for (const [key, field] of Map.prototype.entries.call(value) as Iterable<
          [unknown, unknown]
        >) {
          const index = entries.length
          entries.push([
            prepare(key, { key: `<key ${index}>`, parent: path }),
            prepare(field, { key: `<value ${index}>`, parent: path }),
          ])
        }
      })
      return { tag: Tag.Map, entries }
    }
    if (prototype === Set.prototype) {
      noOwnProperties(value, path)
      const entries: Prepared[] = []
      pending.push(() => {
        for (const field of Set.prototype.values.call(value) as Iterable<unknown>) {
          entries.push(prepare(field, { key: `<item ${entries.length}>`, parent: path }))
        }
      })
      return { tag: Tag.Set, entries }
    }
    if (prototype === Date.prototype) {
      noOwnProperties(value, path)
      return { tag: Tag.Date, time: Date.prototype.getTime.call(value) }
    }
    if (prototype === RegExp.prototype) {
      const lastIndex = dataDescriptor(value, 'lastIndex', path)
      if (
        Reflect.ownKeys(value).length !== 1 ||
        lastIndex.value !== 0 ||
        !lastIndex.writable ||
        lastIndex.enumerable ||
        lastIndex.configurable
      ) {
        unsupported(path, 'RegExp requires its default lastIndex and no extra properties')
      }
      return {
        tag: Tag.RegExp,
        source: regexpSource.call(value) as string,
        flags: (value as RegExp).flags,
      }
    }
    if (prototype === ArrayBuffer.prototype) {
      noOwnProperties(value, path)
      return { tag: Tag.Buffer, bytes: makeBuffer(value, path) }
    }
    if (ArrayBuffer.isView(value)) {
      const kind = viewNames.findIndex((name) => name === viewType.call(value))
      if (kind < 0 || prototype !== viewConstructor(kind).prototype) {
        unsupported(path, 'unsupported typed array or subclass')
      }
      const length = viewLength.call(value) as number
      if (Reflect.ownKeys(value).length !== length) {
        unsupported(path, 'unexpected typed array properties')
      }
      const store = prepare(viewBuffer.call(value), { key: '.buffer', parent: path })
      if (typeof store !== 'object' || store === null || store.tag !== Tag.Buffer) {
        unsupported(path, 'expected a private fixed ArrayBuffer')
      }
      return { tag: Tag.View, store, kind, offset: viewOffset.call(value) as number, length }
    }
    return unsupported(path, 'expected a plain record or supported built-in')
  }

  const prepared = values.map((value, index) =>
    prepare(value, { key: values.length === 1 ? '$' : `$[${index}]` }),
  )
  for (let visit = pending.pop(); visit; visit = pending.pop()) visit()
  return prepared
}
