const reservedNames = new Set(['__proto__', 'constructor', 'prototype'])

export const versionIndex = 2

export function requireSharing(): void {
  if (
    typeof SharedArrayBuffer !== 'function' ||
    globalThis.crossOriginIsolated === false ||
    typeof Atomics !== 'object'
  ) {
    throw new Error(
      'Shared memory requires SharedArrayBuffer, Atomics and browser cross-origin isolation',
    )
  }
}

export function isFieldName(key: unknown): key is string {
  return typeof key === 'string' && !reservedNames.has(key)
}

export function isInt32(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    !Object.is(value, -0) &&
    value >= -0x80000000 &&
    value <= 0x7fffffff
  )
}

export function dataValue(record: object, key: PropertyKey): unknown {
  const property = Object.getOwnPropertyDescriptor(record, key)
  if (!property?.enumerable || !('value' in property)) {
    throw new TypeError(`Expected an own enumerable data property: ${String(key)}`)
  }
  return property.value as unknown
}

export function fixedBufferLength(buffer: unknown): number {
  const prototype = SharedArrayBuffer.prototype
  const length: unknown = Object.getOwnPropertyDescriptor(prototype, 'byteLength')?.get?.call(
    buffer,
  )
  if (
    typeof length !== 'number' ||
    Object.getOwnPropertyDescriptor(prototype, 'growable')?.get?.call(buffer) === true
  ) {
    throw new TypeError('Expected a fixed SharedArrayBuffer')
  }
  return length
}

export function markChanged(words: Int32Array<SharedArrayBuffer>, observedIndex?: number): void {
  Atomics.add(words, versionIndex, 1)
  if (observedIndex === undefined || Atomics.load(words, observedIndex)) {
    Atomics.notify(words, versionIndex)
  }
}
