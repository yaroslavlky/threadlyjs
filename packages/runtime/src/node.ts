import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import type { Transport } from '@threadlyjs/scheduler'
import type { Capabilities, WorkerSource } from './types.js'

export type { Capabilities, WorkerSource } from './types.js'

function asError(error: unknown): Error {
  if (error instanceof Error) return error
  return new Error(typeof error === 'string' ? error : 'Worker transport failed', { cause: error })
}

function notifyFailure(onFailure: (error: Error) => void): (error: unknown) => void {
  let failed = false
  return (error) => {
    if (failed) return
    failed = true
    onFailure(asError(error))
  }
}

/**
 * Start a Node worker from a file or data URL. Worker factories are unsupported.
 * The caller owns the transport and must terminate it after the last reply.
 */
export function createTransport(source: WorkerSource): Transport {
  if (typeof source === 'function') {
    throw new TypeError('Node workers require a URL source; use a URL instead of a bundler factory')
  }
  const worker = new Worker(source)
  let terminated = false
  let workerFailure: Error | undefined
  const listeners = new Set<() => void>()
  const failureHandlers = new Set<(error: unknown) => void>()
  const reportFailure = (error: unknown) => {
    workerFailure ??= asError(error)
    for (const fail of [...failureHandlers]) fail(workerFailure)
  }
  worker.on('error', (error) => {
    reportFailure(error)
  })
  worker.on('exit', (code) => {
    if (!terminated && code !== 0) {
      reportFailure(new Error(`Worker exited with code ${code}`))
    } else if (!terminated && code === 0) {
      reportFailure(new Error('Worker exited unexpectedly'))
    }
  })

  return {
    post(message, transfer) {
      if (terminated) throw new Error('Cannot post to a terminated worker')
      worker.postMessage(message, transfer)
    },
    listen(onMessage, onFailure) {
      if (terminated) throw new Error('Cannot listen to a terminated worker')
      const fail = notifyFailure(onFailure)
      const message = (value: unknown) => onMessage(value)
      const messageError = (error: Error) => fail(error)
      worker.on('message', message)
      worker.on('messageerror', messageError)
      failureHandlers.add(fail)
      if (workerFailure) queueMicrotask(() => fail(workerFailure))
      const unsubscribe = () => {
        worker.off('message', message)
        worker.off('messageerror', messageError)
        failureHandlers.delete(fail)
        listeners.delete(unsubscribe)
      }
      listeners.add(unsubscribe)
      return unsubscribe
    },
    async terminate() {
      if (terminated) return
      terminated = true
      for (const unsubscribe of [...listeners]) unsubscribe()
      await worker.terminate()
    },
  }
}

/** Open the worker side of the parent connection. Throws outside a worker. */
export function parentTransport(): Transport {
  if (!parentPort) throw new Error('parentTransport() is only available in a worker thread')
  const port = parentPort
  let terminated = false
  const listeners = new Set<() => void>()
  return {
    post(message, transfer) {
      if (terminated) throw new Error('Cannot post to a terminated worker')
      port.postMessage(message, transfer)
    },
    listen(onMessage, onFailure) {
      if (terminated) throw new Error('Cannot listen to a terminated worker')
      const fail = notifyFailure(onFailure)
      const message = (value: unknown) => onMessage(value)
      const messageError = (error: Error) => fail(error)
      port.on('message', message)
      port.on('messageerror', messageError)
      const unsubscribe = () => {
        port.off('message', message)
        port.off('messageerror', messageError)
        listeners.delete(unsubscribe)
      }
      listeners.add(unsubscribe)
      return unsubscribe
    },
    async terminate() {
      if (terminated) return
      terminated = true
      for (const unsubscribe of [...listeners]) unsubscribe()
      port.close()
    },
  }
}

/** Inspect the current host without starting a worker. */
export function capabilities(): Capabilities {
  return {
    moduleWorkers: true,
    transferables: true,
    sharedMemory: typeof SharedArrayBuffer !== 'undefined',
    blocking: !isMainThread && typeof Atomics.wait === 'function',
    asyncWait: typeof Atomics.waitAsync === 'function',
    parallelism: availableParallelism(),
  }
}

/** Browser worker services are unavailable on the Node transport. @experimental */
export function registerWorkerService(): never {
  throw new Error('Worker services require a browser host')
}
