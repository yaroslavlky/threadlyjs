import type { Transport } from './transport.js'

const version = 1
const maxFrames = 10
const maxStackLength = 16_384

function isProtocolFrame(value: unknown): value is Record<string, unknown> {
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

function deserializeError(name: string, message: string, frames: unknown) {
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

function serializeError(reason: unknown) {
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

export function serve(
  port: Transport,
  handlers: Record<string, (input: unknown, signal: AbortSignal) => unknown>,
) {
  const registry = new Map(Object.entries(handlers))
  for (const [key, handler] of registry) {
    if (!key || typeof handler !== 'function') throw new TypeError('Invalid registry entry: ' + key)
  }

  let lastRequestId = 0
  let active: AbortController | undefined

  const stop = port.listen(
    async (request) => {
      if (
        isProtocolFrame(request) &&
        request.type === 'cancel' &&
        lastRequestId > 0 &&
        request.id === lastRequestId
      ) {
        active?.abort()
        return
      }
      if (
        !isProtocolFrame(request) ||
        request.type !== 'run' ||
        request.id !== lastRequestId + 1 ||
        typeof request.key !== 'string' ||
        !('input' in request) ||
        active
      ) {
        port.post({ version, type: 'fault' })
        return
      }

      const id = ++lastRequestId
      active = new AbortController()
      try {
        const handler = registry.get(request.key)
        if (!handler) throw new Error('Unknown task: ' + request.key)
        const value = await handler(request.input, active.signal)
        port.post({ version, type: 'result', id, value })
      } catch (reason) {
        // This also handles a successful result that could not be cloned.
        port.post({ version, type: 'error', id, ...serializeError(reason) })
      } finally {
        active = undefined
      }
    },
    () => port.post({ version, type: 'fault' }),
  )

  port.post({ version, type: 'ready', keys: [...registry.keys()] })
  return stop
}

// One connection owns one generation of a worker and at most one in-flight request.
export class Connection {
  private sequence = 0
  private registry?: Set<string>
  private pending: PromiseWithResolvers<unknown> | undefined
  private ready = Promise.withResolvers<void>()
  private unsubscribe: () => void
  private startup: ReturnType<typeof setTimeout>
  private termination?: Promise<void>
  private failure?: Error

  constructor(
    private port: Transport,
    private onFailure: (error: Error) => void,
    startupMs = 10_000,
  ) {
    this.startup = setTimeout(() => this.fail(new Error('Worker startup timed out')), startupMs)
    this.ready.promise.catch(() => {}) // A worker can exit before the first call.
    this.unsubscribe = port.listen(
      (message) => this.receive(message),
      (error) => this.fail(error),
    )
  }

  private receive(message: unknown) {
    if (this.failure) return
    if (!isProtocolFrame(message)) return this.invalid()

    if (message.type === 'ready' && !this.registry) {
      return this.acceptRegistry(message.keys)
    }

    if (
      typeof message.id !== 'number' ||
      !Number.isSafeInteger(message.id) ||
      message.id < 1 ||
      message.id > this.sequence
    ) {
      return this.invalid()
    }

    if (message.type === 'result' && 'value' in message) {
      if (message.id < this.sequence || !this.pending) return
      this.pending.resolve(message.value)
    } else if (
      message.type === 'error' &&
      typeof message.name === 'string' &&
      typeof message.message === 'string'
    ) {
      if (message.id < this.sequence || !this.pending) return
      const error = deserializeError(message.name, message.message, message.frames)
      if (!error) return this.invalid()
      this.pending.reject(error)
    } else {
      return this.invalid()
    }

    this.pending = undefined
  }

  private acceptRegistry(keys: unknown) {
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string' && key.length > 0)) {
      return this.invalid()
    }

    const registry = new Set<string>(keys)
    if (registry.size !== keys.length) return this.invalid()

    this.registry = registry
    clearTimeout(this.startup)
    this.ready.resolve()
  }

  private invalid() {
    this.fail(new Error('Invalid Threadly worker protocol or response'))
  }

  private fail(error: Error) {
    if (this.failure) return
    void this.close(error)
    this.onFailure(error)
  }

  async run(key: string, input: unknown, transfer: ArrayBuffer[] = []): Promise<unknown> {
    await this.ready.promise
    if (this.failure) throw this.failure
    if (!this.registry?.has(key)) throw new Error('Unknown task: ' + key)
    if (this.pending) throw new Error('Worker already busy')

    const pending = Promise.withResolvers<unknown>()
    this.pending = pending
    try {
      this.port.post({ version, type: 'run', id: ++this.sequence, key, input }, transfer)
    } catch (error) {
      this.sequence--
      this.pending = undefined
      throw error
    }

    return pending.promise
  }

  requestStop(): boolean {
    if (!this.pending || this.failure) return false
    try {
      this.port.post({ version, type: 'cancel', id: this.sequence })
      return true
    } catch {
      return false
    }
  }

  close(reason = new Error('Worker closed')): Promise<void> {
    if (!this.termination) {
      this.failure = reason
      clearTimeout(this.startup)
      this.unsubscribe()
      this.ready.reject(reason)
      this.pending?.reject(reason)
      this.pending = undefined
      this.termination = this.port.terminate()
    }
    return this.termination
  }
}
