import { atomicsRequest, withDom } from './atomics.js'
import { endpoint } from './channel.js'
import { hostEvents, workerEvents, type EventOperation } from './events.js'
import type { SyncRequest, Value } from './protocol.js'

type Page = {
  resolveTarget: (id: number) => EventTarget
  encodeTarget: (target: Node) => Value
}

// Keep asynchronous frames and receipts off the task scheduler's RPC channel.
export function taskEventHost(page: Page) {
  const connections = new Set<() => void>()

  function connect(message: object, signal: AbortSignal, operation: EventOperation) {
    if (
      !('port' in message) ||
      !(message.port instanceof MessagePort) ||
      !('revoked' in message) ||
      !(message.revoked instanceof Int32Array) ||
      !(message.revoked.buffer instanceof SharedArrayBuffer) ||
      message.revoked.length !== 1
    ) {
      throw new TypeError('Invalid event connection')
    }
    if (connections.size >= 64) throw new RangeError('Too many event connections')

    const { port, revoked } = message
    const transport = endpoint(port)
    const events = hostEvents(document, transport, true, page.resolveTarget, page.encodeTarget)
    const request: SyncRequest = (operation) => {
      if (operation.kind !== 'event') throw new TypeError('Expected an event operation')
      return events.execute(operation)
    }

    function close() {
      if (!connections.delete(close)) return
      signal.removeEventListener('abort', close)
      // A frame may already be queued on a pooled worker when its job ends.
      Atomics.store(revoked, 0, 1)
      port.postMessage('closed')
      port.close()
      events.clear()
    }

    connections.add(close)
    signal.addEventListener('abort', close, { once: true })
    withDom(events.wrap(transport), request).listen(close, close)
    try {
      return request(operation)
    } catch (error) {
      close()
      throw error
    }
  }

  function clear() {
    const errors: unknown[] = []
    for (const close of connections) {
      try {
        close()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Browser event cleanup failed')
  }

  return { connect, clear }
}

export function taskEventClient(type: string, token: string) {
  let request: SyncRequest | undefined
  let port: MessagePort | undefined
  const events = workerEvents(
    (operation) => {
      if (request) return request(operation)

      const { port1, port2 } = new MessageChannel()
      const transport = endpoint(port1)
      const state = new Int32Array(new SharedArrayBuffer(4))

      const connect = atomicsRequest(
        {
          post(message) {
            if (!message || typeof message !== 'object') {
              throw new TypeError('Expected a browser request')
            }
            globalThis.postMessage(
              { ...message, port: port2, revoked: state },
              { transfer: [port2] },
            )
          },
        },
        5000,
        { type, token },
      )

      try {
        const result = connect(operation)
        const send = atomicsRequest(transport, 5000)
        request = (operation) => {
          if (Atomics.load(state, 0)) throw new Error('Browser DOM bridge closed')
          return send(operation)
        }
        port = port1
        events.wrap(transport, state).listen(
          () => {
            if (port === port1) events.clear()
            port1.close()
          },
          (error) => {
            throw error
          },
        )
        return result
      } catch (error) {
        port1.close()
        port2.close()
        throw error
      }
    },
    () => {
      port?.postMessage('closed')
      port?.close()
      port = undefined
      request = undefined
    },
  )
  return events
}
