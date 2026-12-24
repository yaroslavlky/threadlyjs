import type { Transport } from '@threadlyjs/scheduler'
import type { Capabilities, WorkerSource } from './types.js'

export type { Capabilities, WorkerSource } from './types.js'

function asError(error: unknown): Error {
  if (error instanceof Error) return error
  return new Error(typeof error === 'string' ? error : 'Worker transport failed', { cause: error })
}

function workerScope() {
  const scope = globalThis as typeof globalThis & {
    postMessage: (message: unknown, transfer?: Transferable[]) => void
  }
  if (
    typeof document === 'undefined' &&
    typeof scope.postMessage === 'function' &&
    typeof scope.addEventListener === 'function' &&
    typeof scope.close === 'function'
  ) {
    return scope
  }
}

type Receiver = (payload: unknown, signal: AbortSignal) => void
const services = new Map<string, Receiver>()

/**
 * Register a synchronous host handler for browser worker messages with an explicit
 * `threadly.service.` type. Names must be unique in the current runtime instance.
 * The handler must validate its payload and any access grants. Exceptions fail
 * the worker transport. The second argument is aborted on transport termination
 * so handlers can release worker-owned resources. The returned function removes only this registration.
 * @experimental
 */
export function registerWorkerService(type: string, receive: Receiver): () => void {
  if (
    typeof type !== 'string' ||
    !/^threadly\.service\..+/.test(type) ||
    typeof receive !== 'function'
  ) {
    throw new TypeError('Invalid worker service')
  }
  if (services.has(type)) throw new Error('Worker service already registered')

  services.set(type, receive)
  let active = true

  return () => {
    if (!active) return

    active = false
    services.delete(type)
  }
}

// A transport can have multiple listeners. Run a service once per native event,
// while delivering a service failure to each listener like a worker error.
const routed = new WeakMap<MessageEvent, Error | null>()

function routeService(
  event: MessageEvent<unknown>,
  signal: AbortSignal,
  onFailure: (error: Error) => void,
): boolean {
  const prior = routed.get(event)
  if (prior !== undefined) {
    if (prior) onFailure(prior)
    return true
  }

  const message = event.data
  if (!message || typeof message !== 'object' || !('type' in message)) return false
  if (typeof message.type !== 'string') return false

  const receive = services.get(message.type)
  if (!receive) return false

  try {
    receive(message, signal)
    routed.set(event, null)
  } catch (reason) {
    const error = asError(reason)
    routed.set(event, error)
    onFailure(error)
  }

  return true
}

/**
 * Start a worker from a URL. Browser builds also accept a bundler factory.
 * The caller owns the transport and must terminate it after the last reply.
 */
export function createTransport(source: WorkerSource): Transport {
  const lifetime = new AbortController()
  const worker = typeof source === 'function' ? source() : new Worker(source, { type: 'module' })
  let terminated = false
  const listeners = new Set<() => void>()

  return {
    post(message, transfer) {
      if (terminated) throw new Error('Cannot post to a terminated worker')
      worker.postMessage(message, transfer ?? [])
    },
    listen(onMessage, onFailure) {
      if (terminated) throw new Error('Cannot listen to a terminated worker')
      const handleMessage = (event: MessageEvent<unknown>) => {
        if (routeService(event, lifetime.signal, onFailure)) return

        onMessage(event.data)
      }
      const handleError = (event: ErrorEvent) => {
        event.preventDefault()
        onFailure(asError(event.error ?? event.message))
      }
      const handleMessageError = () =>
        onFailure(new Error('Worker message could not be deserialized'))
      worker.addEventListener('message', handleMessage)
      worker.addEventListener('error', handleError)
      worker.addEventListener('messageerror', handleMessageError)
      const unsubscribe = () => {
        worker.removeEventListener('message', handleMessage)
        worker.removeEventListener('error', handleError)
        worker.removeEventListener('messageerror', handleMessageError)
        listeners.delete(unsubscribe)
      }
      listeners.add(unsubscribe)
      return unsubscribe
    },
    async terminate() {
      if (terminated) return
      terminated = true
      for (const unsubscribe of [...listeners]) unsubscribe()
      lifetime.abort()
      worker.terminate()
    },
  }
}

/** Open the worker side of the parent connection. Throws outside a worker. */
export function parentTransport(): Transport {
  const scope = workerScope()
  if (!scope) {
    throw new Error('parentTransport() is only available in a worker global scope')
  }
  let terminated = false
  const listeners = new Set<() => void>()
  return {
    post(message, transfer) {
      if (terminated) throw new Error('Cannot post to a terminated worker')
      scope.postMessage(message, transfer ?? [])
    },
    listen(onMessage, onFailure) {
      if (terminated) throw new Error('Cannot listen to a terminated worker')
      const message: EventListener = (event) => onMessage((event as MessageEvent<unknown>).data)
      const messageError: EventListener = () =>
        onFailure(new Error('Worker message could not be deserialized'))
      scope.addEventListener('message', message)
      scope.addEventListener('messageerror', messageError)
      const unsubscribe = () => {
        scope.removeEventListener('message', message)
        scope.removeEventListener('messageerror', messageError)
        listeners.delete(unsubscribe)
      }
      listeners.add(unsubscribe)
      return unsubscribe
    },
    async terminate() {
      if (terminated) return
      terminated = true
      for (const unsubscribe of [...listeners]) unsubscribe()
      scope.close()
    },
  }
}

/** Inspect the current host without starting a worker. */
export function capabilities(): Capabilities {
  const sharedMemory = typeof SharedArrayBuffer !== 'undefined'
  return {
    moduleWorkers: typeof Worker !== 'undefined',
    transferables: typeof structuredClone === 'function',
    sharedMemory:
      sharedMemory && (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated),
    blocking:
      !!workerScope() && typeof Atomics !== 'undefined' && typeof Atomics.wait === 'function',
    asyncWait: typeof Atomics !== 'undefined' && typeof Atomics.waitAsync === 'function',
    parallelism: typeof navigator === 'undefined' ? 1 : navigator.hardwareConcurrency || 1,
  }
}

/** Take a synchronous submission snapshot with the same SAB semantics as postMessage. */
export function cloneMessage<T>(value: T, transfer: ArrayBuffer[] = []): T {
  return structuredClone(value, { transfer })
}
