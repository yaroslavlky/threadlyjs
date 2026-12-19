export const version = 1
const maxFrames = 10
const maxStackLength = 16_384

export function isProtocolFrame(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && 'version' in value && value.version === version
  )
}

function stackLocations(stack: unknown) {
  if (typeof stack !== 'string') return []

  // Preserve mapped locations without exposing absolute worker paths.
  const locations: string[] = []
  for (const line of stack.slice(0, maxStackLength).split('\n')) {
    const location = /([^/\\()\s]+:\d+:\d+)\)?$/.exec(line)
    if (location?.[1]) locations.push(location[1])
    if (locations.length === maxFrames) break
  }
  return locations
}

export function deserializeError(name: string, message: string, frames: unknown) {
  const error = new Error(message)
  error.name = name
  if (frames === undefined) return error

  if (!Array.isArray(frames) || frames.length > maxFrames) return
  const valid = frames.every(
    (frame) =>
      typeof frame === 'string' &&
      frame.length <= maxStackLength &&
      /^[^/\\()\s]+:\d+:\d+$/.test(frame),
  )
  if (!valid) return

  if (frames.length) {
    error.stack = `${name}: ${message}\n    at worker ${frames.join('\n    at worker ')}`
  }
  return error
}

export function serializeError(reason: unknown) {
  try {
    if (reason instanceof Error) {
      return {
        name: String(reason.name).slice(0, 128),
        message: String(reason.message).slice(0, 4096),
        frames: stackLocations(reason.stack),
      }
    }
    return { name: 'Error', message: String(reason).slice(0, 4096) }
  } catch {
    return { name: 'Error', message: 'Worker threw an unreadable value' }
  }
}
