// Only the single-copy envelope is eligible. A second argument or a capture
// could alias the same backing store and must travel in the same native clone.
function bytesOf(values: unknown) {
  if (!Array.isArray(values) || values.length !== 1) return
  const value: unknown = values[0]
  if (!value || typeof value !== 'object' || !('copy' in value)) return
  const bytes = value.copy
  if (bytes instanceof Uint8Array || bytes instanceof ArrayBuffer) return bytes
}

export function taskFrame(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    !('count' in input) ||
    input.count !== 0 ||
    !('values' in input)
  ) {
    return
  }
  const bytes = bytesOf(input.values)
  if (bytes) {
    return {
      bytes,
      template: { count: 0, values: [{ copy: null }] },
      path: ['values', '0', 'copy'],
    }
  }
}

export function resultFrame(value: unknown) {
  const bytes = bytesOf(value)
  if (bytes) return { bytes, template: [{ copy: null }], path: ['0', 'copy'] }
}
