import { validateTransfer } from '../scheduler/snapshot.js'
import type { Transport } from '../transport.js'
import {
  answerFrameProbe,
  canShareFrames,
  type FrameAdapter,
  frameABI,
  SharedFrames,
  validFrameSession,
} from './frames.js'
import { isProtocolFrame, serializeError, version } from './protocol.js'

/**
 * Advertise a fixed registry and serve one call at a time on the worker endpoint.
 * Handlers receive an abort signal and a list for reachable, worker-owned result buffers.
 * A result adapter is consulted only on a shared-frame connection, without a transfer list.
 * @returns A function that stops listening without terminating the endpoint.
 */
export function serve(
  port: Transport,
  handlers: Record<
    string,
    (input: unknown, signal: AbortSignal, transfer: ArrayBuffer[]) => unknown
  >,
  options: {
    /** @experimental Identify a single replaceable binary leaf of a trusted result envelope. */
    frameAdapter?: FrameAdapter
    /** Optional application codec advertised alongside the original RPC version. */
    codec?: string
  } = {},
) {
  const registry = new Map(Object.entries(handlers))
  for (const [key, handler] of registry) {
    if (!key || typeof handler !== 'function') throw new TypeError('Invalid registry entry: ' + key)
  }

  let lastRequestId = 0
  let lastCompletedId = 0
  let active: { id: number; controller: AbortController } | undefined
  type Request = { id: number; key: string; input: unknown }
  let waiting: Request | undefined
  let stopped = false
  let failed = false
  let frames: SharedFrames | undefined

  async function execute({ id, key, input }: Request) {
    const controller = new AbortController()
    active = { id, controller }
    let writingFrame = false
    try {
      const handler = registry.get(key)
      if (!handler) throw new Error('Unknown task: ' + key)
      const transfer: ArrayBuffer[] = []
      const value = await handler(input, controller.signal, transfer)
      if (failed) return
      if (transfer.length) validateTransfer(value, transfer)
      writingFrame = !transfer.length && frames !== undefined
      const frame = writingFrame ? frames?.write(id, value) : undefined
      writingFrame = frame !== undefined
      if (frame) port.post({ version, type: 'result', id, frame })
      else port.post({ version, type: 'result', id, value }, transfer)
    } catch (reason) {
      if (writingFrame) frameFault()
      else if (!failed) port.post({ version, type: 'error', id, ...serializeError(reason) })
    } finally {
      lastCompletedId = id
      active = undefined
      if (waiting && !stopped) {
        const next = waiting
        waiting = undefined
        void execute(next)
      }
    }
  }

  function frameFault() {
    failed = true
    shutdown()
    try {
      port.post({ version, type: 'fault' })
    } catch {
      void port.terminate()
    }
  }

  const stop = port.listen(
    (request) => {
      if (isProtocolFrame(request) && request.type === 'frameSetup') {
        if (
          frames ||
          lastRequestId ||
          request.abi !== frameABI ||
          !validFrameSession(request.session) ||
          !answerFrameProbe(request.probe)
        ) {
          return frameFault()
        }
        frames = new SharedFrames(request.session, options.frameAdapter)
        try {
          port.post({ version, type: 'frameReady', session: request.session })
        } catch {
          frameFault()
        }
        return
      }

      if (isProtocolFrame(request) && request.type === 'cancel') {
        const { id } = request
        // A synchronous handler can reply before the event loop delivers its stop.
        // Calls finish in order. Never ignore invalid, future or waiting IDs.
        if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && id <= lastCompletedId) {
          return
        }
        if (active && id === active.id) {
          active.controller.abort()
          return
        }
      }
      if (
        !isProtocolFrame(request) ||
        request.type !== 'run' ||
        request.id !== lastRequestId + 1 ||
        typeof request.key !== 'string' ||
        (!('input' in request) && !('frame' in request)) ||
        waiting ||
        (active && request.pipeline !== true)
      ) {
        if (isProtocolFrame(request) && 'frame' in request) return frameFault()
        port.post({ version, type: 'fault' })
        return
      }

      let input = request.input
      const id = lastRequestId + 1
      if ('frame' in request) {
        if (!frames || 'input' in request) return frameFault()
        try {
          input = frames.read(id, request.frame)
        } catch {
          return frameFault()
        }
      }

      lastRequestId = id
      const call = { id, key: request.key, input }
      if (active) waiting = call
      else void execute(call)
    },
    () => port.post({ version, type: 'fault' }),
  )

  function shutdown() {
    stopped = true
    waiting = undefined
    frames = undefined
    stop()
  }

  port.post({
    version,
    type: 'ready',
    keys: [...registry.keys()],
    pipeline: true,
    ...(options.codec && { codec: options.codec }),
    ...(canShareFrames() ? { frames: frameABI } : {}),
  })
  return shutdown
}
