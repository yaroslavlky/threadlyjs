import { validateTransfer } from '../scheduler/snapshot.js'
import type { Transport } from '../transport.js'
import { isProtocolFrame, serializeError, version } from './protocol.js'

/**
 * Advertise a fixed registry and serve one call at a time on the worker endpoint.
 * Handlers receive an abort signal and a list for reachable, worker-owned result buffers.
 * @returns A function that stops listening without terminating the endpoint.
 */
export function serve(
  port: Transport,
  handlers: Record<
    string,
    (input: unknown, signal: AbortSignal, transfer: ArrayBuffer[]) => unknown
  >,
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

  async function execute({ id, key, input }: Request) {
    const controller = new AbortController()
    active = { id, controller }
    try {
      const handler = registry.get(key)
      if (!handler) throw new Error('Unknown task: ' + key)
      const transfer: ArrayBuffer[] = []
      const value = await handler(input, controller.signal, transfer)
      if (transfer.length) validateTransfer(value, transfer)
      port.post({ version, type: 'result', id, value }, transfer)
    } catch (reason) {
      port.post({ version, type: 'error', id, ...serializeError(reason) })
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

  const stop = port.listen(
    (request) => {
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
        !('input' in request) ||
        waiting ||
        (active && request.pipeline !== true)
      ) {
        port.post({ version, type: 'fault' })
        return
      }

      const call = { id: ++lastRequestId, key: request.key, input: request.input }
      if (active) waiting = call
      else void execute(call)
    },
    () => port.post({ version, type: 'fault' }),
  )

  port.post({ version, type: 'ready', keys: [...registry.keys()], pipeline: true })
  return () => {
    stopped = true
    waiting = undefined
    stop()
  }
}
