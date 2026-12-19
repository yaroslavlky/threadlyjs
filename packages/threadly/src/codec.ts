import {
  createRestorer,
  describe,
  describeMutex,
  describeFixed,
  restoreFixed,
  type FixedDescriptor,
  restoreMutex,
  type Descriptor,
  type MutexDescriptor,
} from '@threadly/memory'

type Value =
  | { copy: unknown }
  | { record: Descriptor }
  | { mutex: MutexDescriptor }
  | { fixed: FixedDescriptor }

function checkData(value: unknown, seen: Set<object>) {
  if (typeof value !== 'object' || value === null || seen.has(value)) return
  seen.add(value)
  if (describe(value) || describeMutex(value) || describeFixed(value))
    throw new TypeError('Pass shared handles as direct arguments')
  if (ArrayBuffer.isView(value)) return
  if (value instanceof Map) {
    for (const [key, item] of value) {
      checkData(key, seen)
      checkData(item, seen)
    }
  } else if (value instanceof Set) {
    for (const item of value) checkData(item, seen)
  } else {
    for (const key of Object.keys(value)) {
      const field = Object.getOwnPropertyDescriptor(value, key)
      if (!field || !('value' in field)) throw new TypeError('Task inputs must use data properties')
      checkData(field.value, seen)
    }
  }
}

export function pack(values: readonly unknown[]): Value[] {
  const seen = new Set<object>()
  return values.map((value) => {
    const record = describe(value)
    if (record) return { record }
    const fixed = describeFixed(value)
    if (fixed) return { fixed }
    const mutex = describeMutex(value)
    if (mutex) return { mutex }
    checkData(value, seen)
    return { copy: value }
  })
}

export function unpack(values: unknown): unknown[] {
  if (!Array.isArray(values)) throw new TypeError('Expected encoded task arguments')
  const restore = createRestorer()
  const handles = new Map<FixedDescriptor | MutexDescriptor, object>()
  return values.map((value: Value) => {
    if (!value || typeof value !== 'object') throw new TypeError('Invalid argument')
    if ('record' in value) return restore(value.record)
    if ('fixed' in value || 'mutex' in value) {
      const descriptor = 'fixed' in value ? value.fixed : value.mutex
      const cached = handles.get(descriptor)
      if (cached) return cached
      const wrapper = 'fixed' in value ? restoreFixed(value.fixed) : restoreMutex(value.mutex)
      handles.set(descriptor, wrapper)
      return wrapper
    }
    if ('copy' in value) return value.copy
    throw new TypeError('Unknown task argument encoding')
  })
}

export function snapshotCaptures(values: unknown[]) {
  // Keep the original descriptors so a capture and argument can alias one buffer in the same graph.
  const captures = pack(values)
  const copies = structuredClone(captures.map((item) => ('copy' in item ? item.copy : undefined)))
  return captures.map((item, i) => ('copy' in item ? { copy: copies[i] } : item))
}

export function decodeCall(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    !('values' in input) ||
    !('count' in input) ||
    !Array.isArray(input.values) ||
    typeof input.count !== 'number' ||
    !Number.isSafeInteger(input.count) ||
    input.count < 0 ||
    input.count > input.values.length
  )
    throw new TypeError('Invalid task payload')
  const values = unpack(input.values)
  return { captures: values.slice(0, input.count), args: values.slice(input.count) }
}
