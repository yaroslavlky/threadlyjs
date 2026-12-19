import type { Transport } from '../transport.js'
import { isProtocolFrame, serializeError, version } from './protocol.js'

/**
 * Advertise a fixed registry and serve one call at a time on the worker endpoint.
 * Handlers receive an abort signal for cooperative cancellation.
 * @returns A function that stops listening without terminating the endpoint.
 */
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
