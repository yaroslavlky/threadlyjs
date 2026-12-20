import type { Transport } from '../transport.js'
import { ThreadlyError } from '../errors.js'
import { deserializeError, isProtocolFrame, version } from './protocol.js'

/**
 * A single worker generation with one active call and optional one-call lookahead.
 * Protocol violations and worker failures close the connection permanently.
 */
export class Connection {
  private sequence = 0
  private registry?: Set<string>
  private pending = new Map<number, PromiseWithResolvers<unknown>>()
  private supportsPipeline = false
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
      this.supportsPipeline = message.pipeline === true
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

    const pending = this.pending.get(message.id)
    if (message.type === 'result' && 'value' in message) {
      if (!pending) return
      pending.resolve(message.value)
    } else if (
      message.type === 'error' &&
      typeof message.name === 'string' &&
      typeof message.message === 'string'
    ) {
      if (!pending) return
      const error = deserializeError(message.name, message.message, message.frames)
      if (!error) return this.invalid()
      pending.reject(error)
    } else {
      return this.invalid()
    }

    this.pending.delete(message.id)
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

  /** A ready transport can snapshot a call synchronously in post(). */
  get isReady() {
    return !!this.registry && !this.failure
  }

  /** The peer can serialize a second request behind the outstanding one. */
  get canPipeline() {
    return this.supportsPipeline && this.pending.size === 1 && !this.failure
  }

  /**
   * Wait for readiness and invoke a registered handler. Rejects if busy or the key is unknown.
   * The worker owns transferred buffers after the message is posted.
   * Set pipeline only for an additional call on a peer advertising lookahead.
   * Both calls remain in flight until their own replies or connection loss.
   */
  async run(
    key: string,
    input: unknown,
    transfer: ArrayBuffer[] = [],
    pipeline = false,
  ): Promise<unknown> {
    if (!this.registry) await this.ready.promise
    if (this.failure) throw this.failure
    if (!this.registry?.has(key)) throw new ThreadlyError('UNKNOWN_TASK', 'Unknown task: ' + key)
    if (this.pending.size && !(pipeline && this.canPipeline)) {
      throw new ThreadlyError('WORKER_BUSY', 'Worker already busy')
    }

    const pending = Promise.withResolvers<unknown>()
    const id = ++this.sequence
    this.pending.set(id, pending)
    try {
      this.port.post({ version, type: 'run', id, key, input, pipeline }, transfer)
    } catch (error) {
      this.sequence--
      this.pending.delete(id)
      throw error
    }

    return pending.promise
  }

  /** Return true if cancellation was posted. The handler may still be running. */
  requestStop(): boolean {
    const id = this.pending.keys().next().value
    if (id === undefined || this.failure) return false
    try {
      this.port.post({ version, type: 'cancel', id })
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
      for (const pending of this.pending.values()) pending.reject(reason)
      this.pending.clear()
      this.termination = this.port.terminate()
    }
    return this.termination
  }
}
