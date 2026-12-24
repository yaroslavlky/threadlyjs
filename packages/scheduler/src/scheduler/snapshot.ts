// Validate before transfer. A buffer moved into an accepted queue entry cannot be returned on cancellation.
export function validateTransfer(input: unknown, transfer: ArrayBuffer[]) {
  const missing = new Set(transfer)
  if (
    missing.size !== transfer.length ||
    transfer.some((buffer) => !(buffer instanceof ArrayBuffer))
  ) {
    throw new TypeError('Expected unique ArrayBuffers')
  }

  const visitedObjects = new Set<object>()

  function visit(value: unknown) {
    if (!value || typeof value !== 'object' || visitedObjects.has(value)) return
    visitedObjects.add(value)

    if (value instanceof ArrayBuffer) {
      missing.delete(value)
    } else if (ArrayBuffer.isView(value)) {
      visit(value.buffer)
    } else if (value instanceof Map) {
      Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
        visit(key)
        visit(item)
      })
    } else if (value instanceof Set) {
      Set.prototype.forEach.call(value, visit)
    } else if (value instanceof Error) {
      const cause = Object.getOwnPropertyDescriptor(value, 'cause')
      if (cause && 'value' in cause) visit(cause.value)
    } else if (
      Array.isArray(value) ||
      (!(Symbol.toStringTag in value) &&
        Object.prototype.toString.call(value) === '[object Object]')
    ) {
      // Structured clone drops extra fields on built-ins such as Date and RegExp.
      for (const key of Object.keys(value)) {
        const prop = Object.getOwnPropertyDescriptor(value, key)
        if (!prop || !('value' in prop)) {
          throw new TypeError('Transfer payload must use data properties')
        }
        visit(prop.value)
      }
    }
  }

  visit(input)
  if (missing.size) throw new TypeError('Unreachable transferable buffer')
}

// Bound the extra work on large object graphs. Only inspect data properties:
// a getter can re-enter admission or close the pool during serialization.
function inspect(value: unknown, seen: Set<object>, buffers?: ArrayBuffer[]): boolean {
  if (value === null || typeof value !== 'object' || seen.has(value)) return true
  if (seen.size >= 32) return false
  seen.add(value)
  if (ArrayBuffer.isView(value)) {
    if (!buffers) return true
    return inspect(value.buffer, seen, buffers)
  }
  if (value instanceof ArrayBuffer) {
    buffers?.push(value)
    return true
  }
  if (Array.isArray(value)) {
    if (value.length > 32) return false
  } else if (Object.getPrototypeOf(value) !== Object.prototype) {
    return false
  }

  let count = 0
  for (const key in value) {
    if (++count > 32) return false
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field || !('value' in field) || !inspect(field.value, seen, buffers)) return false
  }
  return true
}

export function canPostDirectly(input: unknown) {
  return inspect(input, new Set())
}

export function snapshot(
  input: unknown,
  transfer: ArrayBuffer[],
  clone: <T>(value: T, transfer?: ArrayBuffer[]) => T = (value, buffers = []) =>
    structuredClone(value, { transfer: buffers }),
) {
  if (transfer.length) {
    validateTransfer(input, transfer)
    return clone({ input, transfer }, transfer)
  }

  // Only private copies can be moved implicitly. The caller retains every original.
  const copy = clone(input)
  const owned: ArrayBuffer[] = []
  inspect(copy, new Set(), owned)
  return { input: copy, transfer: owned }
}
