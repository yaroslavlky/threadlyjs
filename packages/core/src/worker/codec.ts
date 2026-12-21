import {
  createRestorer,
  describe,
  describeFixed,
  describeJson,
  describeMutex,
  restoreFixed,
  restoreJson,
  restoreMutex,
  type Descriptor,
  type FixedDescriptor,
  type JsonDescriptor,
  type MutexDescriptor,
} from '@threadlyjs/memory'
import { capabilities } from '@threadlyjs/runtime'

type Value =
  | { copy: unknown }
  | { record: Descriptor }
  | { mutex: MutexDescriptor }
  | { fixed: FixedDescriptor }
  | { json: JsonDescriptor }

function checkData(value: unknown, seen: Set<object>, checkHandle = true) {
  if (typeof value !== 'object' || value === null || seen.has(value)) return
  seen.add(value)
  if (
    checkHandle &&
    (describe(value) || describeMutex(value) || describeFixed(value) || describeJson(value))
  ) {
    throw new TypeError('Pass shared handles as direct arguments')
  }
  if (ArrayBuffer.isView(value)) return

  if (value instanceof Map) {
    Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
      checkData(key, seen)
      checkData(item, seen)
    })
  } else if (value instanceof Set) {
    Set.prototype.forEach.call(value, (item: unknown) => checkData(item, seen))
  } else {
    const keys = Object.keys(value)
    if (value instanceof Error) {
      for (const key of ['cause', 'errors']) {
        if (Object.hasOwn(value, key) && !keys.includes(key)) keys.push(key)
      }
    }
    for (const key of keys) {
      const field = Object.getOwnPropertyDescriptor(value, key)
      if (!field || !('value' in field)) throw new TypeError('Task inputs must use data properties')
      checkData(field.value, seen)
    }
  }
}

function packValue(value: unknown, seen: Set<object>): Value {
  if (typeof value !== 'object' || value === null) return { copy: value }
  const record = describe(value)
  if (record) return { record }
  const fixed = describeFixed(value)
  if (fixed) return { fixed }
  const json = describeJson(value)
  if (json) return { json }
  const mutex = describeMutex(value)
  if (mutex) return { mutex }
  // The direct argument has already been checked for all handle types.
  checkData(value, seen, false)
  return { copy: value }
}

export function pack(values: readonly unknown[]): Value[] {
  const seen = new Set<object>()
  return values.map((value) => packValue(value, seen))
}

function envelope(value: unknown): [string, unknown] {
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

export function unpack(values: unknown): unknown[] {
  if (!Array.isArray(values)) throw new TypeError('Expected encoded task arguments')

  // Buffer identity is meaningful within this decoded graph.
  let restoreRecord: ReturnType<typeof createRestorer> | undefined
  let handles: Map<unknown, { tag: string; handle: object }> | undefined
  let buffers: Map<SharedArrayBuffer, object> | undefined

  return Array.from(values, (value: unknown) => {
    const [tag, data] = envelope(value)
    if (tag === 'record') return (restoreRecord ??= createRestorer())(data as Descriptor)
    if (tag === 'copy') return data
    if (tag !== 'json' && tag !== 'fixed' && tag !== 'mutex') {
      throw new TypeError('Unknown task argument encoding')
    }

    handles ??= new Map()
    buffers ??= new Map()
    const cached = handles.get(data)
    if (cached?.tag === tag) return cached.handle

    let wrapper: object
    if (tag === 'json') {
      wrapper = restoreJson(data as JsonDescriptor, capabilities())
    } else if (tag === 'fixed') {
      wrapper = restoreFixed(data as FixedDescriptor)
    } else {
      wrapper = restoreMutex(data as MutexDescriptor)
    }

    const descriptor = describeJson(wrapper) ?? describeFixed(wrapper) ?? describeMutex(wrapper)
    if (!descriptor) throw new TypeError('Invalid shared handle')

    const handle = buffers.get(descriptor.buffer) ?? wrapper
    buffers.set(descriptor.buffer, handle)
    handles.set(data, { tag, handle })
    return handle
  })
}

export function packResult(
  result: unknown,
  inputs: readonly unknown[],
): [Value | { input: number }] {
  const value = packValue(result, new Set())
  if ('copy' in value) return [value]
  // Refer to the exact decoded handle. Its original carrier is available to the caller.
  const index = inputs.indexOf(result)
  return [index === -1 ? value : { input: index }]
}

export function unpackResult(result: unknown, inputs: readonly Value[]): unknown {
  if (!Array.isArray(result) || result.length !== 1) throw new TypeError('Expected one task result')
  const [tag, data] = envelope(result[0])
  if (tag === 'copy') return data
  if (tag !== 'input') return unpack(result)[0]

  const input =
    typeof data === 'number' && Number.isSafeInteger(data) && data >= 0 && data < inputs.length
      ? inputs[data]
      : undefined
  if (!input || 'copy' in input) throw new TypeError('Invalid task result input reference')
  return unpack([input])[0]
}

export function snapshotCaptures(values: unknown[]) {
  // Keep the original descriptors so a capture and argument can alias one buffer in the same graph.
  const captures = pack(values)
  const copies = structuredClone(captures.map((item) => ('copy' in item ? item.copy : undefined)))
  return captures.map((item, i) => ('copy' in item ? { copy: copies[i] } : item))
}

export function decodeCall(input: unknown) {
  if (!input || typeof input !== 'object') throw new TypeError('Invalid task payload')

  const encoded: unknown = Object.getOwnPropertyDescriptor(input, 'values')?.value
  const captureCount: unknown = Object.getOwnPropertyDescriptor(input, 'count')?.value
  if (
    !Array.isArray(encoded) ||
    typeof captureCount !== 'number' ||
    !Number.isSafeInteger(captureCount) ||
    captureCount < 0 ||
    captureCount > encoded.length
  ) {
    throw new TypeError('Invalid task payload')
  }

  // Decode before splitting so references to the same handle stay aliased.
  const values = unpack(encoded)
  return { values, captures: values.slice(0, captureCount), args: values.slice(captureCount) }
}
