import type { Ref } from './arena.js'
import { fixedShape, integer } from './facade-record.js'
import {
  dateValue,
  importCells,
  liveValue,
  primitiveCell,
  regexpValue,
  type Context,
} from './value-graph.js'
import { prepareValues, type NumericView } from './value-input.js'
import { Tag, arrayIndex, invalidBody, sameCell, type Cell } from './value-layout.js'
import {
  copyBuffer,
  read,
  readBuffer,
  readCollection,
  readView,
  replaceBuffer,
  viewBounds,
  writeCollection,
  type Collection,
  type Storage,
  type ViewShape,
} from './value-nodes.js'

function immutableFacade(get: (key: PropertyKey) => unknown): object {
  return new Proxy(Object.create(null) as object, {
    ...fixedShape,
    get(_target, key) {
      return get(key)
    },
    has(_target, key) {
      return get(key) !== undefined
    },
    set: () => false,
    deleteProperty: () => false,
  })
}

const missing = Symbol('missing graph key')

function query(ctx: Context, value: unknown): Cell | string | typeof missing {
  if (value === null || value === undefined) return value
  switch (typeof value) {
    case 'object':
      return ctx.lookup(value) ?? missing
    case 'string':
    case 'boolean':
    case 'number':
    case 'bigint':
      return value
    default:
      return missing
  }
}

function lookupEntry(arena: Storage, entries: Collection, key: ReturnType<typeof query>): number {
  if (key === missing) return -1
  const expected = typeof key === 'string' ? key : primitiveCell(arena, key)
  return entries.findIndex(([cell]) => {
    const candidate = primitiveCell(arena, cell)
    if (typeof candidate === 'string' || typeof expected === 'string') return expected === candidate
    return sameCell(expected, candidate)
  })
}

export function collectionFacade(ctx: Context, ref: Ref, map: boolean): object {
  const arena = ctx.arena
  const readEntries = () =>
    read(arena, ref, map ? Tag.Map : Tag.Set, (body) => readCollection(body, map))
  const storeEntries = (entries: Collection) => arena.replace(ref, writeCollection(entries))

  function set(key: unknown, value: unknown): object {
    const normalized = key === 0 ? 0 : key
    const prepared = prepareValues(
      (object) => ctx.lookup(object),
      map ? [normalized, value] : [normalized],
    )
    const queried = query(ctx, normalized)
    return ctx.run(true, () => {
      const entries = readEntries()
      const index = lookupEntry(arena, entries, queried)
      const previous = entries[index]
      if (previous) {
        if (map) {
          previous[1] = importCells(arena, prepared.slice(1))[0]
          storeEntries(entries)
        }
      } else {
        entries.push(importCells(arena, prepared))
        storeEntries(entries)
      }
      return facade
    })
  }

  function remove(key: unknown): boolean {
    const queried = query(ctx, key)
    return ctx.run(true, () => {
      const entries = readEntries()
      const index = lookupEntry(arena, entries, queried)
      if (index < 0) return false
      entries.splice(index, 1)
      storeEntries(entries)
      return true
    })
  }

  function snapshot(kind: 'keys' | 'values' | 'entries'): unknown[] {
    return ctx.run(false, () =>
      readEntries().map(([key, field]) => {
        if (kind === 'keys') return liveValue(ctx, key)
        if (kind === 'values') return liveValue(ctx, map ? field : key)
        const first = liveValue(ctx, key)
        return [first, map ? liveValue(ctx, field) : first]
      }),
    )
  }

  const methods = new Map<PropertyKey, unknown>([
    [
      'has',
      (key: unknown) => {
        const queried = query(ctx, key)
        return ctx.run(false, () => lookupEntry(arena, readEntries(), queried) >= 0)
      },
    ],
    ['delete', remove],
    [
      'clear',
      () =>
        ctx.run(true, () => {
          if (readEntries().length) storeEntries([])
        }),
    ],
    ['keys', () => snapshot('keys').values()],
    ['values', () => snapshot('values').values()],
    ['entries', () => snapshot('entries').values()],
    [Symbol.iterator, () => snapshot(map ? 'entries' : 'values').values()],
    [
      'forEach',
      (callback: (value: unknown, key: unknown, collection: object) => void, thisArg?: unknown) => {
        if (typeof callback !== 'function') throw new TypeError('Expected a collection callback')
        for (const [key, field] of snapshot('entries') as [unknown, unknown][]) {
          callback.call(thisArg, field, key, facade)
        }
      },
    ],
  ])
  if (map) {
    methods.set('set', set)
    methods.set('get', (key: unknown) => {
      const queried = query(ctx, key)
      return ctx.run(false, () => {
        const entries = readEntries()
        return liveValue(ctx, entries[lookupEntry(arena, entries, queried)]?.[1])
      })
    })
  } else {
    methods.set('add', (key: unknown) => set(key, undefined))
  }

  const facade: object = immutableFacade((key) =>
    ctx.run(false, () => {
      if (key === 'size') return readEntries().length
      arena.tag(ref)
      return methods.get(key)
    }),
  )
  return facade
}

export function dateFacade(ctx: Context, ref: Ref): object {
  const copy = () => ctx.run(false, () => dateValue(ctx.arena, ref))
  return immutableFacade((key) => {
    if (typeof key === 'string' && !/^(?:get|to|valueOf$)/.test(key)) return undefined
    if (typeof key === 'symbol' && key !== Symbol.toPrimitive) return undefined
    const method: unknown = Reflect.get(Date.prototype, key)
    if (typeof method !== 'function') return undefined
    return (...args: unknown[]) => Reflect.apply(method, copy(), args) as unknown
  })
}

const regexpProperties = new Set<PropertyKey>([
  'source',
  'flags',
  'lastIndex',
  'global',
  'ignoreCase',
  'multiline',
  'dotAll',
  'unicode',
  'unicodeSets',
  'sticky',
  'hasIndices',
])

export function regexpFacade(ctx: Context, ref: Ref): object {
  const copy = () => ctx.run(false, () => regexpValue(ctx.arena, ref))
  regexpValue(ctx.arena, ref)
  return immutableFacade((key) => {
    if (regexpProperties.has(key)) return Reflect.get(copy(), key) as unknown
    if (key === 'exec') return (input: string) => copy().exec(input)
    if (key === 'test') return (input: string) => copy().test(input)
    return undefined
  })
}

export function bufferFacade(ctx: Context, ref: Ref): object {
  const shape = () => read(ctx.arena, ref, Tag.Buffer, readBuffer)
  const copy = () => ctx.run(false, () => copyBuffer(ctx.arena, shape()).buffer)
  return immutableFacade((key) => {
    if (key === 'copy') return copy
    if (key === 'byteLength') return ctx.run(false, () => shape().length)
    return undefined
  })
}

function copyView(arena: Storage, view: ViewShape): NumericView {
  const { constructor, buffer, width } = viewBounds(arena, view)
  return new constructor(
    copyBuffer(arena, buffer, view.offset, view.length * width).buffer,
    0,
    view.length,
  )
}

export function viewFacade(ctx: Context, ref: Ref): object {
  const arena = ctx.arena
  const shape = () => read(arena, ref, Tag.View, readView)
  const initial = shape()
  const { constructor, width } = viewBounds(arena, initial)
  const copy = () => ctx.run(false, () => copyView(arena, shape()))

  function getElement(view: ViewShape, index: number): number | bigint | undefined {
    if (index < 0 || index >= view.length) return undefined
    const { buffer } = viewBounds(arena, view)
    const bytes = copyBuffer(arena, buffer, view.offset + index * width, width)
    return new constructor(bytes.buffer, 0, 1)[0]
  }

  function set(source: ArrayLike<number | bigint>, start: number = 0): void {
    const offset = integer(start)
    if (offset < 0 || offset > initial.length) {
      throw new RangeError('Typed view set is out of bounds')
    }
    const sourceRef = typeof source === 'object' && source !== null ? ctx.lookup(source) : undefined
    function convert(input: ArrayLike<number | bigint>, length: number): NumericView {
      if (length > initial.length - offset) throw new RangeError('Typed view set is out of bounds')
      const data = new constructor(length)
      if (ArrayBuffer.isView(input)) {
        data.set(input)
      } else {
        for (let index = 0; index < length; index++) data[index] = input[index] as number | bigint
      }
      return data
    }

    const external = sourceRef ? undefined : convert(source, Math.max(0, integer(source.length)))
    ctx.run(true, () => {
      const target = shape()
      const { buffer } = viewBounds(arena, target)
      let data = external
      if (sourceRef) {
        const local = copyView(arena, read(arena, sourceRef, Tag.View, readView))
        data = convert(local, local.length)
      }
      if (!data) throw invalidBody()
      replaceBuffer(arena, buffer, target.offset + offset * width, new Uint8Array(data.buffer))
    })
  }

  return new Proxy(Object.create(null) as object, {
    ...fixedShape,
    get(_target, key) {
      if (key === 'at') {
        return (position: number) => {
          const offset = integer(position)
          return ctx.run(false, () => {
            const view = shape()
            return getElement(view, offset < 0 ? view.length + offset : offset)
          })
        }
      }
      if (key === 'copy') return copy
      if (key === 'set') return set
      if (key === Symbol.iterator || key === 'values') return () => copy()[Symbol.iterator]()
      if (key === 'keys') return () => copy().keys()
      if (key === 'entries') return () => copy().entries()
      return ctx.run(false, () => {
        const view = shape()
        if (key === 'buffer') return ctx.wrap(view.store)
        if (key === 'length') return view.length
        if (key === 'byteOffset') return view.offset
        if (key === 'byteLength') return view.length * width
        if (key === 'BYTES_PER_ELEMENT') return width
        const index = typeof key === 'string' ? arrayIndex(key) : undefined
        return index === undefined ? undefined : getElement(view, index)
      })
    },
    set(_target, key, value: unknown) {
      const index = typeof key === 'string' ? arrayIndex(key) : undefined
      if (index === undefined || index >= initial.length) return false
      const data = new constructor(1)
      data[0] = value as number | bigint
      return ctx.run(true, () => {
        const view = shape()
        const { buffer } = viewBounds(arena, view)
        replaceBuffer(arena, buffer, view.offset + index * width, new Uint8Array(data.buffer))
        return true
      })
    },
    deleteProperty: () => false,
    has(_target, key) {
      return ctx.run(false, () => {
        const view = shape()
        if (key === Symbol.iterator) return true
        if (typeof key !== 'string') return false
        const index = arrayIndex(key)
        return index === undefined ? viewMembers.has(key) : index < view.length
      })
    },
    ownKeys() {
      return ctx.run(false, () =>
        Array.from({ length: shape().length }, (_, index) => String(index)),
      )
    },
    getOwnPropertyDescriptor(_target, key) {
      return ctx.run(false, () => {
        const index = typeof key === 'string' ? arrayIndex(key) : undefined
        const view = shape()
        if (index === undefined || index >= view.length) return undefined
        return {
          value: getElement(view, index),
          configurable: true,
          enumerable: true,
          writable: true,
        }
      })
    },
  })
}

const viewMembers = new Set([
  'length',
  'byteOffset',
  'byteLength',
  'BYTES_PER_ELEMENT',
  'buffer',
  'at',
  'copy',
  'set',
  'keys',
  'values',
  'entries',
])
