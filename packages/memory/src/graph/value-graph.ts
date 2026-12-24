import type { Ref } from './arena.js'
import { prepareValues, type Lookup, type Prepared, type PreparedNode } from './value-input.js'
import {
  Tag,
  arrayIndex,
  decodeBigInt,
  encode,
  encodeBigInt,
  invalidBody,
  bufferPageBytes,
  pageLength,
  type Cell,
  type Primitive,
} from './value-layout.js'
import {
  arrayContents,
  copyBuffer,
  fieldsBody,
  read,
  readArray,
  readBuffer,
  readCollection,
  readFields,
  readView,
  store,
  viewBounds,
  writeArray,
  writeArrayPage,
  writeBuffer,
  writeCollection,
  writeView,
  type ArrayShape,
  type Fields,
  type Storage,
} from './value-nodes.js'

/** Realm-local graph access. The owner supplies synchronization, identity and pinning. */
export interface Context {
  arena: Storage
  run<T>(write: boolean, fn: () => T): T
  wrap(ref: Ref): object
  lookup(value: object): Ref | undefined
}

/** Prepare caller data without executing user reflection or copying external bytes under the gate. */
export function prepareGraph(lookup: Lookup, value: object): PreparedNode {
  const [root] = prepareValues(lookup, [value])
  if (typeof root !== 'object' || root === null) throw new TypeError('Expected a graph object')
  return root
}

export function asRef(cell: Cell): Ref {
  if (typeof cell !== 'object' || cell === null) throw invalidBody()
  return cell
}

export function importCells(arena: Storage, values: readonly Prepared[]): Cell[] {
  const seen = new Map<PreparedNode, Ref>()
  const pending: [Ref, Exclude<PreparedNode, { tag: 'reference' }>][] = []
  function cell(value: Prepared): Cell {
    if (typeof value === 'string') {
      return store(
        arena,
        Tag.String,
        encode((body) => body.text(value)),
      )
    }
    if (typeof value === 'bigint' && BigInt.asIntN(64, value) !== value) {
      return store(arena, Tag.BigInt, encodeBigInt(value))
    }
    if (typeof value !== 'object' || value === null) return value
    if (value.tag === 'reference') {
      arena.tag(value.ref)
      return value.ref
    }

    const existing = seen.get(value)
    if (existing) return existing
    const ref = arena.allocate(value.tag, 0)
    seen.set(value, ref)
    pending.push([ref, value])
    return ref
  }

  function writeFields(fields: [string, Prepared][]): Fields {
    return new Map(
      fields.map(([key, value]) => {
        const field = cell(value)
        return [
          key,
          store(
            arena,
            Tag.Property,
            encode((body) => body.cell(field)),
          ),
        ]
      }),
    )
  }

  function writeNode([ref, value]: (typeof pending)[number]): void {
    let bytes: Uint8Array
    switch (value.tag) {
      case Tag.Record:
        bytes = fieldsBody(writeFields(value.fields))
        break
      case Tag.Array: {
        const pages = new Map<number, Map<number, Cell>>()
        const named: [string, Prepared][] = []
        for (const [key, field] of value.fields) {
          const index = arrayIndex(key)
          if (index === undefined) {
            named.push([key, field])
            continue
          }
          const page = Math.floor(index / pageLength)
          let cells = pages.get(page)
          if (!cells) {
            cells = new Map()
            pages.set(page, cells)
          }
          cells.set(index % pageLength, cell(field))
        }
        bytes = writeArray({
          length: value.length,
          fields: writeFields(named),
          pages: new Map(
            [...pages].map(([page, cells]) => [
              page,
              store(arena, Tag.ArrayPage, writeArrayPage(cells)),
            ]),
          ),
        })
        break
      }
      case Tag.Map:
        bytes = writeCollection(
          value.entries.map(([key, value]) => [cell(key === 0 ? 0 : key), cell(value)]),
        )
        break
      case Tag.Set:
        bytes = writeCollection(value.entries.map((entry) => [cell(entry === 0 ? 0 : entry)]))
        break
      case Tag.Date:
        bytes = encode((body) => body.number(value.time))
        break
      case Tag.RegExp:
        bytes = encode((body) => {
          body.text(value.source)
          body.text(value.flags)
        })
        break
      case Tag.Buffer: {
        const pages: Ref[] = []
        for (let offset = 0; offset < value.bytes.length; offset += bufferPageBytes) {
          pages.push(
            store(arena, Tag.BufferPage, value.bytes.subarray(offset, offset + bufferPageBytes)),
          )
        }
        bytes = writeBuffer({ length: value.bytes.byteLength, pages })
        break
      }
      case Tag.View:
        bytes = writeView({
          store: asRef(cell(value.store)),
          kind: value.kind,
          offset: value.offset,
          length: value.length,
        })
        break
    }
    arena.replace(ref, bytes)
  }

  const cells = values.map(cell)
  for (let next = pending.pop(); next; next = pending.pop()) writeNode(next)
  return cells
}

/** Publish a prepared object inside a write operation. */
export function importPreparedGraph(ctx: Context, value: PreparedNode): Ref {
  return asRef(importCells(ctx.arena, [value])[0])
}

/** Import an already trusted JS graph inside a write operation. Prefer preparing external input first. */
export function importGraph(ctx: Context, value: object): Ref {
  return importPreparedGraph(
    ctx,
    prepareGraph((object) => ctx.lookup(object), value),
  )
}

export function objectTag(tag: number): void {
  if (tag < Tag.Record || tag > Tag.View) throw invalidBody()
}

export function primitiveCell(arena: Storage, value: Cell): Primitive | Ref {
  if (typeof value !== 'object' || value === null) return value
  const tag = arena.tag(value)
  if (tag === Tag.String) return read(arena, value, tag, (body) => body.text())
  if (tag === Tag.BigInt) return read(arena, value, tag, decodeBigInt)
  objectTag(tag)
  return value
}

export function liveValue(ctx: Context, cell: Cell): Primitive | object {
  const value = primitiveCell(ctx.arena, cell)
  return typeof value === 'object' && value !== null ? ctx.wrap(value) : value
}

export function fieldCell(arena: Storage, ref: Ref): Cell {
  return read(arena, ref, Tag.Property, (body) => body.cell())
}

export function dateValue(arena: Storage, ref: Ref): Date {
  return new Date(read(arena, ref, Tag.Date, (body) => body.number()))
}

export function regexpValue(arena: Storage, ref: Ref): RegExp {
  const [source, flags] = read(
    arena,
    ref,
    Tag.RegExp,
    (body) => [body.text(), body.text()] as const,
  )
  return new RegExp(source, flags)
}

/** Copy one consistent graph, with cycles, aliases and backing-store relationships intact. */
export function snapshotGraph(ctx: Context, ref: Ref): object {
  const arena = ctx.arena
  const seen = new Map<number, Map<number, object>>()
  const pending: (() => void)[] = []
  function visit(cell: Cell): Primitive | object {
    const value = primitiveCell(arena, cell)
    if (typeof value !== 'object' || value === null) return value
    let generations = seen.get(value.slot)
    if (!generations) {
      generations = new Map()
      seen.set(value.slot, generations)
    }
    const previous = generations.get(value.generation)
    if (previous) return previous
    const object = create(value, arena.tag(value))
    generations.set(value.generation, object)
    return object
  }

  function define(target: object, key: PropertyKey, value: Cell): void {
    Object.defineProperty(target, key, {
      value: visit(value),
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }

  function fillFields(target: object, fields: Fields): void {
    for (const [key, property] of fields) define(target, key, fieldCell(arena, property))
  }

  function create(value: Ref, tag: number): object {
    switch (tag) {
      case Tag.Record: {
        const record = {}
        pending.push(() => fillFields(record, read(arena, value, tag, readFields)))
        return record
      }
      case Tag.Array: {
        const shape: ArrayShape = read(arena, value, tag, readArray)
        const array = new Array<unknown>(shape.length)
        pending.push(() => {
          for (const [index, cell] of arrayContents(arena, shape)) define(array, index, cell)
          fillFields(array, shape.fields)
        })
        return array
      }
      case Tag.Map: {
        const map = new Map()
        pending.push(() => {
          for (const [key, field] of read(arena, value, tag, (body) =>
            readCollection(body, true),
          )) {
            map.set(visit(key), visit(field))
          }
        })
        return map
      }
      case Tag.Set: {
        const set = new Set()
        pending.push(() => {
          for (const [field] of read(arena, value, tag, (body) => readCollection(body, false))) {
            set.add(visit(field))
          }
        })
        return set
      }
      case Tag.Date:
        return dateValue(arena, value)
      case Tag.RegExp:
        return regexpValue(arena, value)
      case Tag.Buffer:
        return copyBuffer(arena, read(arena, value, tag, readBuffer)).buffer
      case Tag.View: {
        const view = read(arena, value, tag, readView)
        const { constructor } = viewBounds(arena, view)
        const buffer = visit(view.store)
        if (!(buffer instanceof ArrayBuffer)) throw invalidBody()
        return new constructor(buffer, view.offset, view.length)
      }
      default:
        throw invalidBody()
    }
  }

  const root = visit(ref)
  if (typeof root !== 'object' || root === null) throw invalidBody()
  for (let fill = pending.pop(); fill; fill = pending.pop()) fill()
  return root
}
