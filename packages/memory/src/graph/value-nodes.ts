import type { Arena, Ref } from './arena.js'
import { viewConstructor } from './value-input.js'
import {
  Reader,
  Tag,
  arrayIndex,
  bufferPageBytes,
  encode,
  invalidBody,
  pageLength,
  skipBigInt,
  type Cell,
} from './value-layout.js'

export type Storage = Pick<Arena, 'allocate' | 'tag' | 'replace'> & { read(ref: Ref): Uint8Array }
export type Fields = Map<string, Ref>
export interface ArrayShape {
  length: number
  fields: Fields
  pages: Map<number, Ref>
}
export interface BufferShape {
  length: number
  pages: Ref[]
}
export interface ViewShape {
  store: Ref
  kind: number
  offset: number
  length: number
}
export type Collection = Cell[][]

export function store(arena: Storage, tag: number, bytes: Uint8Array): Ref {
  const ref = arena.allocate(tag, bytes.byteLength)
  arena.replace(ref, bytes)
  return ref
}

export function read<T>(arena: Storage, ref: Ref, tag: number, decode: (body: Reader) => T): T {
  if (arena.tag(ref) !== tag) throw invalidBody()
  const body = new Reader(arena.read(ref))
  const value = decode(body)
  body.finish()
  return value
}

export function fieldsBody(fields: Fields): Uint8Array {
  return encode((body) => {
    body.u32(fields.size)
    for (const [name, ref] of fields) {
      body.text(name)
      body.ref(ref)
    }
  })
}

export function readFields(body: Reader): Fields {
  const count = body.u32()
  const fields: Fields = new Map()
  for (let index = 0; index < count; index++) fields.set(body.text(), body.ref())
  if (fields.size !== count) throw invalidBody()
  return fields
}

export function findField(arena: Storage, ref: Ref, key: string): Ref | undefined {
  if (arena.tag(ref) !== Tag.Record) throw invalidBody()
  const body = new Reader(arena.read(ref))
  const count = body.u32()
  for (let index = 0; index < count; index++) {
    const matches = body.matchesText(key)
    const field = body.ref()
    if (matches) return field
  }
  body.finish()
  return undefined
}

export function fieldKeys(fields: Fields): string[] {
  const indexed: [number, string][] = []
  const named: string[] = []
  for (const key of fields.keys()) {
    const index = arrayIndex(key)
    if (index === undefined) named.push(key)
    else indexed.push([index, key])
  }
  indexed.sort((left, right) => left[0] - right[0])
  return indexed.map(([, key]) => key).concat(named)
}

export function writeArray(shape: ArrayShape): Uint8Array {
  return encode((body) => {
    body.u32(shape.length)
    body.u32(shape.pages.size)
    for (const [index, ref] of shape.pages) {
      body.u32(index)
      body.ref(ref)
    }
    body.u32(shape.fields.size)
    for (const [name, ref] of shape.fields) {
      body.text(name)
      body.ref(ref)
    }
  })
}

export function readArray(body: Reader): ArrayShape {
  const length = body.u32()
  const count = body.u32()
  const pages = new Map<number, Ref>()
  for (let index = 0; index < count; index++) {
    const page = body.u32()
    if (page * pageLength >= length) throw invalidBody()
    pages.set(page, body.ref())
  }
  if (pages.size !== count) throw invalidBody()
  return { length, pages, fields: readFields(body) }
}

export function writeArrayPage(cells: Map<number, Cell>): Uint8Array {
  return encode((body) => {
    let mask = 0
    for (const index of cells.keys()) mask |= 1 << index
    body.u32(mask)
    for (let index = 0; index < pageLength; index++) {
      if ((mask & (1 << index)) !== 0) body.cell(cells.get(index))
    }
  })
}

export function readArrayPage(body: Reader): Map<number, Cell> {
  const mask = body.u32()
  const cells = new Map<number, Cell>()
  for (let index = 0; index < pageLength; index++) {
    if ((mask & (1 << index)) !== 0) cells.set(index, body.cell())
  }
  return cells
}

export function arrayContents(arena: Storage, shape: ArrayShape): Map<number, Cell> {
  const elements = new Map<number, Cell>()
  for (const [index, ref] of [...shape.pages].sort(([left], [right]) => left - right)) {
    for (const [offset, cell] of read(arena, ref, Tag.ArrayPage, readArrayPage)) {
      const element = index * pageLength + offset
      if (element >= shape.length) throw invalidBody()
      elements.set(element, cell)
    }
  }
  return elements
}

export function readCollection(body: Reader, map: boolean): Collection {
  const count = body.u32()
  const entries: Collection = []
  for (let index = 0; index < count; index++) {
    entries.push(map ? [body.cell(), body.cell()] : [body.cell()])
  }
  return entries
}

export function writeCollection(entries: Collection): Uint8Array {
  return encode((body) => {
    body.u32(entries.length)
    for (const entry of entries) {
      for (const cell of entry) body.cell(cell)
    }
  })
}

export function writeBuffer(shape: BufferShape): Uint8Array {
  return encode((body) => {
    body.u32(shape.length)
    for (const ref of shape.pages) body.ref(ref)
  })
}

export function readBuffer(body: Reader): BufferShape {
  const length = body.u32()
  const pages: Ref[] = []
  for (let offset = 0; offset < length; offset += bufferPageBytes) pages.push(body.ref())
  return { length, pages }
}

export function writeView(shape: ViewShape): Uint8Array {
  return encode((body) => {
    body.ref(shape.store)
    body.u8(shape.kind)
    body.u32(shape.offset)
    body.u32(shape.length)
  })
}

export function readView(body: Reader): ViewShape {
  return { store: body.ref(), kind: body.u8(), offset: body.u32(), length: body.u32() }
}

export function viewBounds(
  arena: Storage,
  shape: ViewShape,
): {
  buffer: BufferShape
  constructor: ReturnType<typeof viewConstructor>
  width: number
} {
  const buffer = read(arena, shape.store, Tag.Buffer, readBuffer)
  const constructor = viewConstructor(shape.kind)
  const width = constructor.BYTES_PER_ELEMENT
  if (shape.offset % width !== 0 || shape.length * width > buffer.length - shape.offset) {
    throw invalidBody()
  }
  return { buffer, constructor, width }
}

function visitBufferRange(
  arena: Storage,
  buffer: BufferShape,
  from: number,
  length: number,
  visit: (ref: Ref, page: Uint8Array, offset: number, count: number, start: number) => void,
): void {
  if (from < 0 || length < 0 || length > buffer.length - from) throw invalidBody()
  for (let start = 0; start < length;) {
    const absolute = from + start
    const index = Math.floor(absolute / bufferPageBytes)
    const offset = absolute % bufferPageBytes
    const ref = buffer.pages[index]
    if (!ref || arena.tag(ref) !== Tag.BufferPage) throw invalidBody()
    const page = arena.read(ref)
    if (page.byteLength !== Math.min(bufferPageBytes, buffer.length - index * bufferPageBytes)) {
      throw invalidBody()
    }
    const count = Math.min(length - start, page.byteLength - offset)
    visit(ref, page, offset, count, start)
    start += count
  }
}

export function copyBuffer(
  arena: Storage,
  buffer: BufferShape,
  from = 0,
  length = buffer.length,
): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(length)
  visitBufferRange(arena, buffer, from, length, (_ref, page, offset, count, start) => {
    result.set(page.subarray(offset, offset + count), start)
  })
  return result
}

export function replaceBuffer(
  arena: Storage,
  buffer: BufferShape,
  from: number,
  bytes: Uint8Array,
): void {
  visitBufferRange(arena, buffer, from, bytes.byteLength, (ref, old, offset, count, start) => {
    const page = old.slice()
    page.set(bytes.subarray(start, start + count), offset)
    arena.replace(ref, page)
  })
}

function scanBody(
  tag: number,
  bytes: Uint8Array,
  visit: (ref: Ref) => void,
  map?: (ref: Ref) => Ref,
): void {
  const body = new Reader(bytes, map)
  const cell = (value: Cell): void => {
    if (typeof value === 'object' && value !== null) visit(value)
  }
  switch (tag) {
    case Tag.Record:
      for (const ref of readFields(body).values()) visit(ref)
      break
    case Tag.Array: {
      const shape = readArray(body)
      for (const ref of shape.fields.values()) visit(ref)
      for (const ref of shape.pages.values()) visit(ref)
      break
    }
    case Tag.ArrayPage:
      for (const value of readArrayPage(body).values()) cell(value)
      break
    case Tag.Property:
      cell(body.cell())
      break
    case Tag.Map:
    case Tag.Set:
      for (const entry of readCollection(body, tag === Tag.Map)) {
        for (const value of entry) cell(value)
      }
      break
    case Tag.Buffer:
      for (const ref of readBuffer(body).pages) visit(ref)
      break
    case Tag.View:
      visit(readView(body).store)
      break
    case Tag.Date:
      body.number()
      break
    case Tag.RegExp:
      body.skipText()
      body.skipText()
      break
    case Tag.String:
      body.skipText()
      break
    case Tag.BigInt:
      skipBigInt(body)
      break
    case Tag.BufferPage:
      return
    default:
      throw invalidBody()
  }
  body.finish()
}

/** Enumerate strong references in the supplied storage body, under the arena gate. */
export function edges(tag: number, bytes: Uint8Array): Ref[] {
  const refs: Ref[] = []
  scanBody(tag, bytes, (ref) => refs.push(ref))
  return refs
}

/** Rewrite references in a private body before publishing a transaction. */
export function remapEdges(tag: number, bytes: Uint8Array, resolve: (ref: Ref) => Ref): void {
  scanBody(tag, bytes, () => {}, resolve)
}
