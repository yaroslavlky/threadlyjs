import type { Transport } from '../transport.js'
import { ThreadlyError } from '../errors.js'
import { deserializeError, isProtocolFrame, version } from './protocol.js'

/**
 * A single worker generation with at most one outstanding call.
 * Protocol violations and worker failures close the connection permanently.
 */
export class Connection {
  private sequence = 0
  private registry?: Set<string>
  private pending: PromiseWithResolvers<unknown> | undefined
  private ready = Promise.withResolvers<void>()
  private unsubscribe: () => void
  private startup: ReturnType<typeof setTimeout>
  private termination?: Promise<void>
  private failure?: Error

  /**
   * Wait for the worker to announce its registry.
   * @param port - Endpoint owned by this connection.
   * @param onFailure - Called on a transport or protocol failure, including startup timeout.
   * @param startupMs - Milliseconds allowed for the handshake. Defaults to 10,000.
   */
  constructor(
    private port: Transport,
    private onFailure: (error: Error) => void,
    startupMs = 10_000,
  ) {
    this.startup = setTimeout(
      () => this.fail(new ThreadlyError('STARTUP_TIMEOUT', 'Worker startup timed out')),
      startupMs,
    )
    this.ready.promise.catch(() => {}) // A worker can exit before the first call.
    this.unsubscribe = port.listen(
      (message) => this.receive(message),
      (error) => this.fail(new ThreadlyError('WORKER_FAILED', error.message, { cause: error })),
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
    this.fail(new ThreadlyError('INVALID_PROTOCOL', 'Invalid Threadly worker protocol or response'))
  }

  private fail(error: Error) {
    if (this.failure) return
    void this.close(error)
    this.onFailure(error)
  }

  /**
   * Wait for readiness and invoke a registered handler. Rejects if busy or the key is unknown.
   * The worker owns transferred buffers after the message is posted.
   */
  async run(key: string, input: unknown, transfer: ArrayBuffer[] = []): Promise<unknown> {
    await this.ready.promise
    if (this.failure) throw this.failure
    if (!this.registry?.has(key)) throw new ThreadlyError('UNKNOWN_TASK', 'Unknown task: ' + key)
    if (this.pending) throw new ThreadlyError('WORKER_BUSY', 'Worker already busy')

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

  /** Return true if cancellation was posted. The handler may still be running. */
  requestStop(): boolean {
    if (!this.pending || this.failure) return false
    try {
      this.port.post({ version, type: 'cancel', id: this.sequence })
      return true
    } catch {
      return false
    }
  }

  /** Reject outstanding work and terminate the endpoint once, even if called repeatedly. */
  close(reason: Error = new ThreadlyError('WORKER_CLOSED', 'Worker closed')): Promise<void> {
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
