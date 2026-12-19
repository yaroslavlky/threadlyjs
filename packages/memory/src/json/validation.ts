import { dataValue } from '../layout.js'

// Reject values that JSON.stringify would silently omit, coerce or invoke.
function validate(value: unknown, ancestors: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return
  if (typeof value !== 'object') throw new TypeError('Expected JSON data')
  if (ancestors.has(value)) throw new TypeError('Shared JSON cannot contain cycles')

  ancestors.add(value)

  const keys = Reflect.ownKeys(value)
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1) {
      throw new TypeError('Expected a dense JSON array without extra properties')
    }
    for (let i = 0; i < value.length; i++) validate(dataValue(value, i), ancestors)
  } else {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Expected a plain JSON object')
    }
    for (const key of keys) {
      if (typeof key !== 'string') throw new TypeError('Expected JSON string keys')
      validate(dataValue(value, key), ancestors)
    }
  }

  ancestors.delete(value)
}

export function encode(value: unknown, capacity: number): Uint8Array {
  validate(value, new Set())
  const text = JSON.stringify(value)
  if (text.length > capacity) throw new RangeError('Shared JSON capacity exceeded')
  const encoded = new TextEncoder().encode(text)
  if (encoded.length > capacity) throw new RangeError('Shared JSON capacity exceeded')
  return encoded
}
