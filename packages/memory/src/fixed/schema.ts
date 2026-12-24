import { dataValue, isFieldName } from '../layout.js'

export const maxDataBytes = 1_048_576
const maxTextBytes = 65_536
const maxArrayLength = 16_384
const maxDepth = 16
const maxNodes = 4_096

// A UTF-8 field starts with two Int32 words (writer lock, publication version),
// followed by two slots, each with a byte length and a bounded payload.
export const textHeaderBytes = 2 * Int32Array.BYTES_PER_ELEMENT

type ScalarTag = 'bool' | 'i32' | 'f32' | 'f64' | 'i64'
type ScalarSchema = ScalarTag | { readonly kind: 'utf8'; readonly bytes: number }
type ArraySchema = {
  readonly kind: 'array'
  readonly length: number
  readonly element: FixedSchema | ScalarSchema | ArraySchema
}

/**
 * A tree of records, bounded arrays and scalar fields. Use `bool`, `i32`,
 * `i64`, `f32`, `f64` or a UTF-8 field with a byte capacity.
 * @experimental
 */
export type FixedSchema = { readonly [name: string]: FixedSchema | ScalarSchema | ArraySchema }

type FixedLeafValue<S extends ScalarSchema> = S extends 'bool'
  ? boolean
  : S extends 'i64'
    ? bigint
    : S extends ScalarTag
      ? number
      : string

type FixedRecord<S extends FixedSchema> = FixedBrand<
  {
    [K in keyof S]: S[K] extends 'i32' ? K : never
  }[keyof S]
> & {
  -readonly [K in keyof S as S[K] extends ScalarSchema ? K : never]: S[K] extends ScalarSchema
    ? FixedLeafValue<S[K]>
    : never
} & {
  readonly [K in keyof S as S[K] extends ScalarSchema ? never : K]: FixedValue<S[K]>
}

type FixedArray<S extends ArraySchema['element']> = {
  readonly length: number
  /** Read one element. Out-of-bounds indices throw a RangeError. */
  get(index: number): FixedValue<S>
} & (S extends ScalarSchema
  ? {
      /** Write one scalar element at a valid zero-based index. */
      set(index: number, value: FixedLeafValue<S>): void
    }
  : object)

type FixedValue<S> = S extends ScalarSchema
  ? FixedLeafValue<S>
  : S extends ArraySchema
    ? FixedArray<S['element']>
    : S extends FixedSchema
      ? FixedRecord<S>
      : never

declare const fixedBrand: unique symbol
export type FixedBrand<K = PropertyKey> = { readonly [fixedBrand]: { keys: K } }

/** A typed view with writable scalar fields and stable nested record and array views. @experimental */
export type Fixed<S extends FixedSchema> = FixedRecord<S>

interface BaseLayout {
  bytes: number
  alignment: 4 | 8
}

interface ScalarLayout extends BaseLayout {
  kind: ScalarTag
}

export interface TextLayout extends BaseLayout {
  kind: 'utf8'
  capacity: number
  stride: number
}

export interface RecordLayout extends BaseLayout {
  kind: 'record'
  fields: readonly { name: string; offset: number; layout: Layout }[]
}

export interface ArrayLayout extends BaseLayout {
  kind: 'array'
  length: number
  stride: number
  element: Layout
}

export type LeafLayout = ScalarLayout | TextLayout
type Layout = LeafLayout | RecordLayout | ArrayLayout

export function align(bytes: number, alignment: number): number {
  return Math.ceil(bytes / alignment) * alignment
}

export function checkedSize(value: unknown, limit: number, message: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > limit) {
    throw new RangeError(message)
  }
  return value
}

export function compileSchema(input: unknown): { layout: RecordLayout; schema: FixedSchema } {
  const ancestors = new Set<object>()
  let nodes = 0

  function compileRecord(
    value: object,
    keys: (string | symbol)[],
    depth: number,
  ): { layout: RecordLayout; schema: FixedSchema } {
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
  }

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
      if (typeof BigInt64Array !== 'function') {
        throw new Error('Fixed 64-bit fields require BigInt64Array')
      }
      return { layout: { kind: value, bytes: 8, alignment: 8 }, schema: value }
    }

    if (typeof value !== 'object' || value === null) {
      throw new TypeError('Invalid fixed schema node')
    }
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
          layout: { kind, capacity, stride, bytes: textHeaderBytes + 2 * stride, alignment: 4 },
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

      return compileRecord(value, keys, depth)
    } finally {
      ancestors.delete(value)
    }
  }

  const { layout, schema } = compile(input, 0)
  if (layout.kind !== 'record') throw new TypeError('Expected a fixed record schema')
  return { layout, schema: schema as FixedSchema }
}
