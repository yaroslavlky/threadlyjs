import { cloneMessage } from '@threadlyjs/runtime'
export type Copy = { copy: unknown }
export type Container =
  | { object: [string, number][] }
  | { array: [length: number, fields: [string, number][]] }
  | { map: [number, number][] }
  | { set: number[] }
export type Mixed<T> = { mixed: [root: number, table: (T | Copy | Container)[]] }

function forEachField(value: object, visit: (key: string, child: unknown) => void) {
  const keys = Object.keys(value)
  if (value instanceof Error) {
    for (const key of ['cause', 'errors']) {
      if (Object.hasOwn(value, key) && !keys.includes(key)) keys.push(key)
    }
  }

  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field || !('value' in field)) throw new TypeError('Task inputs must use data properties')
    visit(key, field.value)
  }
}

function binary(value: object) {
  return (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)
  )
}

export function encode<T extends object>(
  values: readonly unknown[],
  describe: (value: object) => T | undefined,
  isHandle: (node: T | Copy | Container) => node is T,
  snapshot: boolean,
): (T | Copy | Mixed<T>)[] {
  if (!snapshot && values.length === 1 && (values[0] === null || typeof values[0] !== 'object')) {
    return [{ copy: values[0] }]
  }
  // Native clone can carry the entire payload unless a handle is nested.
  // Map iteration visits newly discovered objects without indexing primitive leaves.
  const seen = new Map<object, T | undefined>()
  function inspect(value: unknown) {
    if (!value || typeof value !== 'object') return
    if (!seen.has(value)) seen.set(value, describe(value))
    return seen.get(value)
  }

  const direct: (T | Copy)[] = []
  for (const value of values) direct.push(inspect(value) ?? { copy: value })
  let mixed = false
  function visit(child: unknown) {
    if (inspect(child)) mixed = true
  }
  for (const [value, handle] of seen) {
    if (handle || binary(value)) continue
    if (value instanceof Map) {
      Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
        visit(key)
        visit(item)
      })
    } else if (value instanceof Set) {
      Set.prototype.forEach.call(value, visit)
    } else {
      forEachField(value, (_, child) => visit(child))
    }
    if (mixed) return encodeMixed(values, inspect, snapshot)
  }

  if (snapshot) snapshotCopies(direct.filter((node): node is Copy => !isHandle(node)))
  return direct
}

function encodeMixed<T extends object>(
  values: readonly unknown[],
  describe: (value: object) => T | undefined,
  snapshot: boolean,
): Mixed<T>[] {
  const pending: unknown[] = []
  const indices = new Map<object, number>()
  const table: (T | Container | Copy)[] = []

  function index(value: unknown): number {
    if (value && typeof value === 'object') {
      const known = indices.get(value)
      if (known !== undefined) return known
      indices.set(value, pending.length)
    }
    return pending.push(value) - 1
  }

  const roots = Array.from(values, index)
  for (let cursor = 0; cursor < pending.length; cursor++) {
    table.push(encodeNode(pending[cursor], describe, index))
  }

  if (snapshot) snapshotCopies(table.filter((node): node is Copy => 'copy' in node))
  return roots.map((root) => ({ mixed: [root, table] }))
}

function encodeNode<T>(
  value: unknown,
  describe: (value: object) => T | undefined,
  read: (child: unknown) => number,
): Container | Copy | T {
  if (!value || typeof value !== 'object') return { copy: value }
  const handle = describe(value)
  if (handle) return handle
  if (binary(value)) return { copy: value }

  if (value instanceof Map) {
    const entries: [number, number][] = []
    Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
      entries.push([read(key), read(item)])
    })
    return { map: entries }
  }
  if (value instanceof Set) {
    const entries: number[] = []
    Set.prototype.forEach.call(value, (item: unknown) => entries.push(read(item)))
    return { set: entries }
  }

  const entries: [string, number][] = []
  forEachField(value, (key, child) => entries.push([key, read(child)]))
  if (Array.isArray(value)) return { array: [value.length, entries] }
  const prototype = Object.getPrototypeOf(value)
  if (prototype === Object.prototype || prototype === null) return { object: entries }

  if (entries.length || !(value instanceof Date || value instanceof RegExp)) {
    throw new TypeError('Unsupported container in mixed task value')
  }
  return { copy: value }
}

function snapshotCopies(nodes: Copy[]) {
  // Clone the native leaves together without changing any descriptor's buffer identity.
  const copies = cloneMessage(nodes.map((node) => node.copy))
  nodes.forEach((node, i) => {
    node.copy = copies[i]
  })
}

export function envelope(value: unknown): [string, unknown] {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid encoded task value')
  const keys = Reflect.ownKeys(value)
  const key = keys[0]
  if (keys.length !== 1 || typeof key !== 'string') {
    throw new TypeError('Invalid task value envelope')
  }
  const field = Object.getOwnPropertyDescriptor(value, key)
  if (!field?.enumerable || !('value' in field)) throw new TypeError('Invalid task value field')
  return [key, field.value as unknown]
}

function invalidMixed(): never {
  throw new TypeError('Invalid mixed task value')
}

export function validIndex(value: unknown, length: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < length
}

export function mixedValue(data: unknown): [number, unknown[]] {
  if (!Array.isArray(data) || data.length !== 2) return invalidMixed()
  const [root, table]: unknown[] = data
  if (!Array.isArray(table) || !validIndex(root, table.length)) return invalidMixed()
  return [root, table]
}

function fieldEntries(data: unknown, length?: number): [string, unknown][] {
  if (!Array.isArray(data)) return invalidMixed()

  const keys = new Set<string>()
  return Array.from(data, (pair: unknown) => {
    if (!Array.isArray(pair) || pair.length !== 2) return invalidMixed()
    const [key, edge]: unknown[] = pair
    if (typeof key !== 'string' || keys.has(key)) return invalidMixed()
    if (length !== undefined) {
      const index = Number(key) >>> 0
      const isIndex = index !== 0xffffffff && String(index) === key
      if (key === 'length' || (isIndex && index >= length)) return invalidMixed()
    }
    keys.add(key)
    return [key, edge]
  })
}

function defineFields(
  target: object,
  entries: [string, unknown][],
  read: (edge: unknown) => unknown,
) {
  for (const [key, edge] of entries) {
    Object.defineProperty(target, key, {
      value: read(edge),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
}

function arrayLength(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff
}

/** Allocate the shells first; fill edges only after every target has an identity. */
export function decodeTable(
  table: unknown[],
  leaf: (tag: string, data: unknown, node: number) => unknown,
): unknown[] {
  const fill: (() => void)[] = []
  const nodes = Array.from(table, (wire: unknown, i) => {
    const [tag, data] = envelope(wire)
    if (tag === 'object') {
      const record = {}
      const entries = fieldEntries(data)
      fill.push(() => defineFields(record, entries, read))
      return record
    }
    if (tag === 'array') {
      if (!Array.isArray(data) || data.length !== 2) return invalidMixed()
      const [length, fields]: unknown[] = data
      if (!arrayLength(length)) return invalidMixed()
      const array: unknown[] = new Array(length)
      const entries = fieldEntries(fields, length)
      fill.push(() => defineFields(array, entries, read))
      return array
    }
    if (tag === 'map') {
      if (!Array.isArray(data)) return invalidMixed()
      const map = new Map()
      fill.push(() => {
        for (const pair of data as unknown[]) {
          if (!Array.isArray(pair) || pair.length !== 2) return invalidMixed()
          map.set(read(pair[0]), read(pair[1]))
        }
      })
      return map
    }
    if (tag === 'set') {
      if (!Array.isArray(data)) return invalidMixed()
      const set = new Set()
      fill.push(() => {
        for (const edge of data as unknown[]) set.add(read(edge))
      })
      return set
    }
    return leaf(tag, data, i)
  })

  function read(edge: unknown) {
    if (!validIndex(edge, nodes.length)) return invalidMixed()
    return nodes[edge]
  }

  for (const apply of fill) apply()
  return nodes
}
