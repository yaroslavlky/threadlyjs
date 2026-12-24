import { isFieldName } from '../layout.js'
import type { Ref } from './arena.js'
import { fieldCell, importCells, liveValue, type Context } from './value-graph.js'
import { prepareValues } from './value-input.js'
import { Tag, arrayIndex, encode, maxArrayLength, pageLength, type Cell } from './value-layout.js'
import {
  arrayContents,
  fieldKeys,
  findField,
  fieldsBody,
  read,
  readArray,
  readArrayPage,
  readFields,
  store,
  writeArray,
  writeArrayPage,
  type ArrayShape,
  type Fields,
  type Storage,
} from './value-nodes.js'

export const fixedShape = {
  defineProperty: () => false,
  preventExtensions: () => false,
  setPrototypeOf: () => false,
}

function setField(arena: Storage, fields: Fields, key: string, value: Cell): boolean {
  const prop = fields.get(key)
  const bytes = encode((body) => body.cell(value))
  if (prop) {
    arena.replace(prop, bytes)
    return false
  }
  fields.set(key, store(arena, Tag.Property, bytes))
  return true
}

function descriptor(value: unknown, enumerable: boolean): PropertyDescriptor {
  return { value, enumerable, writable: true, configurable: true }
}

function checkKey(key: PropertyKey): asserts key is string {
  if (!isFieldName(key) || typeof key !== 'string') {
    throw new TypeError('Invalid shared graph property name')
  }
}

export function recordFacade(ctx: Context, ref: Ref): object {
  const arena = ctx.arena
  const getFields = () => read(arena, ref, Tag.Record, readFields)
  const field = (key: PropertyKey) =>
    typeof key === 'string' ? findField(arena, ref, key) : undefined
  return new Proxy(Object.create(null) as object, {
    ...fixedShape,
    get(_target, key) {
      return ctx.run(false, () => {
        const prop = field(key)
        return prop ? liveValue(ctx, fieldCell(arena, prop)) : undefined
      })
    },
    set(_target, key, value: unknown) {
      checkKey(key)
      const prepared = prepareValues((object) => ctx.lookup(object), [value])
      return ctx.run(true, () => {
        const prop = field(key)
        const [cell] = importCells(arena, prepared)
        if (prop) {
          arena.replace(
            prop,
            encode((body) => body.cell(cell)),
          )
        } else {
          const fields = getFields()
          setField(arena, fields, key, cell)
          arena.replace(ref, fieldsBody(fields))
        }
        return true
      })
    },
    deleteProperty(_target, key) {
      return ctx.run(true, () => {
        const fields = getFields()
        if (typeof key === 'string' && fields.delete(key)) arena.replace(ref, fieldsBody(fields))
        return true
      })
    },
    has(_target, key) {
      return ctx.run(false, () => field(key) !== undefined)
    },
    ownKeys() {
      return ctx.run(false, () => fieldKeys(getFields()))
    },
    getOwnPropertyDescriptor(_target, key) {
      return ctx.run(false, () => {
        const prop = field(key)
        return prop ? descriptor(liveValue(ctx, fieldCell(arena, prop)), true) : undefined
      })
    },
  })
}

function arrayPage(arena: Storage, shape: ArrayShape, index: number): Map<number, Cell> {
  const page = shape.pages.get(index)
  return page ? read(arena, page, Tag.ArrayPage, readArrayPage) : new Map()
}

function updatePage(
  arena: Storage,
  shape: ArrayShape,
  index: number,
  cells: Map<number, Cell>,
): boolean {
  const page = shape.pages.get(index)
  if (cells.size === 0) return shape.pages.delete(index)
  const bytes = writeArrayPage(cells)
  if (page) {
    arena.replace(page, bytes)
    return false
  }
  shape.pages.set(index, store(arena, Tag.ArrayPage, bytes))
  return true
}

function setElements(
  arena: Storage,
  shape: ArrayShape,
  first: number,
  values: readonly Cell[],
): boolean {
  let changed = false
  for (let offset = 0; offset < values.length;) {
    const index = first + offset
    const pageIndex = Math.floor(index / pageLength)
    const page = arrayPage(arena, shape, pageIndex)
    const count = Math.min(pageLength - (index % pageLength), values.length - offset)
    for (let i = 0; i < count; i++) page.set((index + i) % pageLength, values[offset + i])
    if (updatePage(arena, shape, pageIndex, page)) changed = true
    offset += count
  }
  const length = first + values.length
  if (length <= shape.length) return changed
  shape.length = length
  return true
}

function trimArray(arena: Storage, shape: ArrayShape, length: number): void {
  if (length < shape.length) {
    const boundary = Math.floor(length / pageLength)
    for (const index of shape.pages.keys()) {
      if (index > boundary) shape.pages.delete(index)
    }
    const page = arrayPage(arena, shape, boundary)
    for (const index of page.keys()) {
      if (index >= length % pageLength) page.delete(index)
    }
    updatePage(arena, shape, boundary, page)
  }
  shape.length = length
}

function element(arena: Storage, shape: ArrayShape, index: number): Cell {
  if (index >= shape.length) return undefined
  return arrayPage(arena, shape, Math.floor(index / pageLength)).get(index % pageLength)
}

export function integer(value: unknown): number {
  const number = +(value as number)
  return Number.isNaN(number) ? 0 : Math.trunc(number)
}

function arrayLength(value: unknown): number {
  const length = +(value as number)
  if (!Number.isInteger(length) || length < 0 || length > maxArrayLength) {
    throw new RangeError('Invalid shared array length')
  }
  return length
}

export function arrayFacade(ctx: Context, ref: Ref): object {
  const arena = ctx.arena
  const getShape = () => read(arena, ref, Tag.Array, readArray)
  const save = (shape: ArrayShape) => arena.replace(ref, writeArray(shape))
  const prepare = (values: readonly unknown[]) =>
    prepareValues((object) => ctx.lookup(object), values)

  function entries() {
    return ctx.run(false, () => {
      const shape = getShape()
      const fields = new Map<number, unknown>()
      for (const [index, cell] of arrayContents(arena, shape)) {
        fields.set(index, liveValue(ctx, cell))
      }
      return { length: shape.length, fields }
    })
  }

  function iterator(kind: 'keys' | 'values' | 'entries'): IterableIterator<unknown> {
    const { length, fields } =
      kind === 'keys'
        ? { length: ctx.run(false, () => getShape().length), fields: undefined }
        : entries()
    return (function* () {
      for (let index = 0; index < length; index++) {
        if (kind === 'keys') yield index
        else if (kind === 'entries') yield [index, fields?.get(index)]
        else yield fields?.get(index)
      }
    })()
  }

  const methods = new Map<PropertyKey, unknown>([
    [
      'at',
      (index: number) => {
        const offset = integer(index)
        return ctx.run(false, () => {
          const shape = getShape()
          const at = offset < 0 ? shape.length + offset : offset
          return at < 0 || at >= shape.length
            ? undefined
            : liveValue(ctx, element(arena, shape, at))
        })
      },
    ],
    [
      'push',
      (...values: unknown[]) => {
        const prepared = prepare(values)
        return ctx.run(true, () => {
          const shape = getShape()
          if (values.length > maxArrayLength - shape.length) {
            throw new RangeError('Invalid shared array length')
          }
          if (setElements(arena, shape, shape.length, importCells(arena, prepared))) save(shape)
          return shape.length
        })
      },
    ],
    [
      'pop',
      () =>
        ctx.run(true, () => {
          const shape = getShape()
          if (shape.length === 0) return undefined
          const value = element(arena, shape, shape.length - 1)
          trimArray(arena, shape, shape.length - 1)
          save(shape)
          return liveValue(ctx, value)
        }),
    ],
    ['keys', () => iterator('keys')],
    ['values', () => iterator('values')],
    ['entries', () => iterator('entries')],
    [Symbol.iterator, () => iterator('values')],
    [
      'forEach',
      (callback: (value: unknown, key: number, object: object) => void, thisArg?: unknown) => {
        if (typeof callback !== 'function') throw new TypeError('Expected an array callback')
        for (const [index, value] of entries().fields) callback.call(thisArg, value, index, facade)
      },
    ],
  ])

  const facade: object = new Proxy(Object.create(null) as object, {
    ...fixedShape,
    get(_target, key) {
      return ctx.run(false, () => {
        const shape = getShape()
        if (key === 'length') return shape.length
        if (typeof key === 'string') {
          const index = arrayIndex(key)
          if (index !== undefined) return liveValue(ctx, element(arena, shape, index))
          const field = shape.fields.get(key)
          if (field) return liveValue(ctx, fieldCell(arena, field))
        }
        return methods.get(key)
      })
    },
    set(_target, key, value: unknown) {
      checkKey(key)
      if (key === 'length') {
        const length = arrayLength(value)
        return ctx.run(true, () => {
          const shape = getShape()
          if (length !== shape.length) {
            trimArray(arena, shape, length)
            save(shape)
          }
          return true
        })
      }

      const index = arrayIndex(key)
      const prepared = prepare([value])
      return ctx.run(true, () => {
        const shape = getShape()
        const cells = importCells(arena, prepared)
        const changed =
          index === undefined
            ? setField(arena, shape.fields, key, cells[0])
            : setElements(arena, shape, index, cells)
        if (changed) save(shape)
        return true
      })
    },
    deleteProperty(_target, key) {
      if (key === 'length') return false
      return ctx.run(true, () => {
        const shape = getShape()
        if (typeof key !== 'string') return true
        const index = arrayIndex(key)
        if (index === undefined) {
          if (shape.fields.delete(key)) save(shape)
          return true
        }
        const pageIndex = Math.floor(index / pageLength)
        const page = arrayPage(arena, shape, pageIndex)
        if (page.delete(index % pageLength) && updatePage(arena, shape, pageIndex, page)) {
          save(shape)
        }
        return true
      })
    },
    has(_target, key) {
      return ctx.run(false, () => {
        if (key === 'length' || methods.has(key)) return true
        if (typeof key !== 'string') return false
        const shape = getShape()
        const index = arrayIndex(key)
        return index === undefined
          ? shape.fields.has(key)
          : index < shape.length &&
              arrayPage(arena, shape, Math.floor(index / pageLength)).has(index % pageLength)
      })
    },
    ownKeys() {
      return ctx.run(false, () => {
        const shape = getShape()
        const indexed = [...arrayContents(arena, shape).keys()].map(String)
        return [...indexed, 'length', ...shape.fields.keys()]
      })
    },
    getOwnPropertyDescriptor(_target, key) {
      return ctx.run(false, () => {
        const shape = getShape()
        if (key === 'length') return descriptor(shape.length, false)
        if (typeof key !== 'string') return undefined
        const index = arrayIndex(key)
        if (index === undefined) {
          const prop = shape.fields.get(key)
          return prop ? descriptor(liveValue(ctx, fieldCell(arena, prop)), true) : undefined
        }
        const page = arrayPage(arena, shape, Math.floor(index / pageLength))
        const offset = index % pageLength
        return index < shape.length && page.has(offset)
          ? descriptor(liveValue(ctx, page.get(offset)), true)
          : undefined
      })
    },
  })
  return facade
}
