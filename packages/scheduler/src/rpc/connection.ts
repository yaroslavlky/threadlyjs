import type { Transport } from '../transport.js'
import { ThreadlyError } from '../errors.js'
import {
  canShareFrames,
  type FrameAdapter,
  frameABI,
  frameProbe,
  frameProbeAnswered,
  SharedFrames,
} from './frames.js'
import { deserializeError, isProtocolFrame, version } from './protocol.js'

let nextFrameSession = 0

/** Synchronous, non-throwing notifications for one invocation's transport lifecycle. */
type CallLifecycle = {
  /** The transport accepted this request, including any transferred ownership. */
  dispatched(): void
  /** A matching, valid response arrived and any framed bytes were copied. */
  settled(): void
}
type PendingCall = PromiseWithResolvers<unknown> & { lifecycle?: CallLifecycle }

/**
 * A single worker generation with one active call and optional one-call lookahead.
 * Protocol violations and worker failures close the connection permanently.
 */
export class Connection {
  private sequence = 0
  private registry?: Set<string>
  private pending = new Map<number, PendingCall>()
  private supportsPipeline = false
  private codec?: string
  private ready = Promise.withResolvers<void>()
  private unsubscribe: () => void
  private startup: ReturnType<typeof setTimeout>
  private termination?: Promise<void>
  private failure?: Error
  private frameOffer: { session: number; probe: SharedArrayBuffer } | undefined
  private frames: SharedFrames | undefined

  /**
   * Wait for the worker to announce its registry.
   * @param port - Endpoint owned by this connection.
   * @param onFailure - Called on a transport or protocol failure, including startup timeout.
   * @param startupMs - Milliseconds allowed for the handshake. Defaults to 10,000.
   * @param options - Experimental shared binary frames for a trusted peer. Defaults to native RPC.
   */
  constructor(
    private port: Transport,
    private onFailure: (error: Error) => void,
    startupMs = 10_000,
    private options: {
      /** @experimental Opt in to copying eligible fixed binary values through reusable SAB slots. */
      sharedFrames?: boolean
      /** @experimental Identify a single replaceable binary leaf of a trusted request envelope. */
      frameAdapter?: FrameAdapter
    } = {},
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
      if (typeof message.codec === 'string') this.codec = message.codec
      this.supportsPipeline = message.pipeline === true
      return this.acceptRegistry(message.keys, message.frames)
    }

    if (message.type === 'frameReady') {
      const offer = this.frameOffer
      if (!offer || message.session !== offer.session || !frameProbeAnswered(offer.probe)) {
        return this.invalid()
      }
      this.frames = new SharedFrames(offer.session, this.options.frameAdapter)
      this.frameOffer = undefined
      return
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
    let value: unknown
    let error: Error | undefined
    if (message.type === 'result' && 'frame' in message) {
      if (!pending || !this.frames || 'value' in message) return this.invalid()
      try {
        value = this.frames.read(message.id, message.frame)
      } catch {
        return this.invalid()
      }
    } else if (message.type === 'result' && 'value' in message) {
      if (!pending) return
      value = message.value
    } else if (
      message.type === 'error' &&
      typeof message.name === 'string' &&
      typeof message.message === 'string'
    ) {
      if (!pending) return
      error = deserializeError(message.name, message.message, message.frames)
      if (!error) return this.invalid()
    } else {
      return this.invalid()
    }

    try {
      pending.lifecycle?.settled()
    } catch (cause) {
      return this.fail(
        new ThreadlyError('WORKER_FAILED', 'RPC settlement observer failed', { cause }),
      )
    }
    this.pending.delete(message.id)
    if (error) pending.reject(error)
    else pending.resolve(value)
  }

  private acceptRegistry(keys: unknown, frames: unknown) {
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string' && key.length > 0)) {
      return this.invalid()
    }

    const registry = new Set<string>(keys)
    if (registry.size !== keys.length) return this.invalid()

    this.registry = registry
    if (frames === frameABI && this.options.sharedFrames && canShareFrames()) {
      this.offerFrames()
    }
    clearTimeout(this.startup)
    this.ready.resolve()
  }

  private offerFrames() {
    if (nextFrameSession === Number.MAX_SAFE_INTEGER) return
    try {
      const offer = { session: ++nextFrameSession, probe: frameProbe() }
      this.frameOffer = offer
      this.port.post({ version, type: 'frameSetup', abi: frameABI, ...offer })
    } catch {
      // Some transports expose SAB locally but cannot carry it to this peer.
      this.frameOffer = undefined
    }
  }

  private invalid() {
    this.fail(new ThreadlyError('INVALID_PROTOCOL', 'Invalid Threadly worker protocol or response'))
  }

  private fail(error: Error) {
    if (this.failure) return
    // The owner can observe termination failure through the cached close promise.
    this.close(error).catch(() => {})
    this.onFailure(error)
  }

  /** A ready transport can snapshot a call synchronously in post(). */
  get isReady() {
    return !!this.registry && !this.failure
  }

  /** Check a negotiated application codec after the handshake. */
  requireCodec(codec?: string) {
    if (codec && this.codec !== codec) {
      throw new ThreadlyError(
        'INVALID_PROTOCOL',
        'Worker does not support ' + codec + '; rebuild both endpoints',
      )
    }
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
   * Lifecycle callbacks do not run for requests or responses that were not accepted.
   */
  async run(
    key: string,
    input: unknown,
    transfer: ArrayBuffer[] = [],
    pipeline = false,
    lifecycle?: CallLifecycle,
    codec?: string,
    beforePost?: () => void,
  ): Promise<unknown> {
    if (!this.registry) await this.ready.promise
    if (this.failure) throw this.failure
    if (!this.registry?.has(key)) throw new ThreadlyError('UNKNOWN_TASK', 'Unknown task: ' + key)
    if (this.pending.size && !(pipeline && this.canPipeline)) {
      throw new ThreadlyError('WORKER_BUSY', 'Worker already busy')
    }

    const pending: PendingCall = Promise.withResolvers<unknown>()
    if (lifecycle) pending.lifecycle = lifecycle
    this.requireCodec(codec)
    beforePost?.()
    const id = ++this.sequence
    this.pending.set(id, pending)
    let writingFrame = !transfer.length && this.frames !== undefined
    try {
      const frame = writingFrame ? this.frames?.write(id, input) : undefined
      writingFrame = frame !== undefined
      if (frame) this.port.post({ version, type: 'run', id, key, pipeline, frame })
      else this.port.post({ version, type: 'run', id, key, input, pipeline }, transfer)
    } catch (error) {
      if (writingFrame) {
        this.fail(
          new ThreadlyError('WORKER_FAILED', 'Could not publish shared request', { cause: error }),
        )
        return pending.promise
      }
      this.sequence--
      this.pending.delete(id)
      throw error
    }

    try {
      lifecycle?.dispatched()
    } catch (cause) {
      this.fail(new ThreadlyError('WORKER_FAILED', 'RPC dispatch observer failed', { cause }))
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
      this.frameOffer = undefined
      this.frames = undefined
      for (const pending of this.pending.values()) pending.reject(reason)
      this.pending.clear()
      this.termination = Promise.resolve().then(() => this.port.terminate())
    }
    return this.termination
  }
}
