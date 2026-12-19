// Validate before transfer. A buffer moved into an accepted queue entry cannot be returned on cancellation.
export function snapshot(input: unknown, transfer: ArrayBuffer[]) {
  if (transfer.length === 0) return { input: structuredClone(input), transfer: [] }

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

  return structuredClone({ input, transfer }, { transfer })
}
