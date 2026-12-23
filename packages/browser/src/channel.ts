import type { WorkerSource } from '@threadlyjs/runtime'
import type { Transport } from '@threadlyjs/scheduler'

const connect = 'threadly.browser.connect@1'

// The only session message sent on the public worker channel transfers a private port.
// Ordinary postMessage traffic from a tag must never enter the scheduler or DOM router.
export function endpoint(port: MessagePort, worker?: Worker): Transport {
  let closed = false

  return {
    post(message, transfer) {
      if (closed) throw new Error('Browser channel closed')
      port.postMessage(message, transfer ?? [])
    },

    listen(onMessage, onFailure) {
      if (closed) throw new Error('Browser channel closed')

      const receive = (event: MessageEvent) => onMessage(event.data)
      const invalid = () => onFailure(new Error('Browser message could not be deserialized'))
      const fail = (event: ErrorEvent) => {
        event.preventDefault()
        onFailure(new Error(event.message || 'Browser worker failed'))
      }

      port.addEventListener('message', receive)
      port.addEventListener('messageerror', invalid)
      worker?.addEventListener('error', fail)
      port.start()

      return () => {
        port.removeEventListener('message', receive)
        port.removeEventListener('messageerror', invalid)
        worker?.removeEventListener('error', fail)
      }
    },

    async terminate() {
      if (closed) return

      closed = true
      port.close()
      worker?.terminate()
    },
  }
}

export function openChannel(source: WorkerSource, type: WorkerType = 'module'): Transport {
  const worker = typeof source === 'function' ? source() : new Worker(source, { type })
  const { port1, port2 } = new MessageChannel()

  try {
    worker.postMessage({ type: connect }, [port2])
    return endpoint(port1, worker)
  } catch (error) {
    port1.close()
    port2.close()
    worker.terminate()
    throw error
  }
}

export function acceptChannel(start: (port: Transport) => void) {
  function receive(event: MessageEvent<unknown>) {
    const message = event.data
    if (!message || typeof message !== 'object' || !('type' in message)) return
    if (message.type !== connect) return

    const port = event.ports[0]
    if (!port || event.ports.length !== 1) throw new TypeError('Expected one browser port')

    globalThis.removeEventListener('message', receive)
    start(endpoint(port))
  }

  globalThis.addEventListener('message', receive)
}
