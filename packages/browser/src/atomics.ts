import type { Transport } from '@threadlyjs/scheduler'
import { isOperation, requestType, type SyncRequest, type Value } from './protocol.js'

const capacity = 64 * 1024
const headerSize = Int32Array.BYTES_PER_ELEMENT

const waiting = 0
const expired = -1
const overflow = -2

const encoder = new TextEncoder()
const decoder = new TextDecoder()

type Reply = { value: Value } | { error: string; name: string }

function publish(buffer: SharedArrayBuffer, result: Reply) {
  const state = new Int32Array(buffer, 0, 1)
  const data = new Uint8Array(buffer, headerSize)

  const json = JSON.stringify(result)
  const bytes = json.length <= capacity ? encoder.encode(json) : undefined
  const status = bytes && bytes.length <= capacity ? bytes.length : overflow
  if (bytes && status !== overflow) data.set(bytes)

  // Publish only after all payload bytes are visible to the reader.
  if (Atomics.compareExchange(state, 0, waiting, status) === waiting) Atomics.notify(state, 0)
}

function respond(buffer: SharedArrayBuffer, operation: unknown, execute: SyncRequest) {
  if (Atomics.load(new Int32Array(buffer, 0, 1), 0) !== waiting) return

  try {
    if (!isOperation(operation)) throw new TypeError('Invalid browser operation')

    publish(buffer, { value: execute(operation) })
  } catch (reason) {
    const error = reason instanceof Error ? reason : new Error('Browser operation failed')
    publish(buffer, { error: error.message, name: error.name })
  }
}

// DOM requests travel in the reverse direction while Connection awaits a task result.
export function withDom(port: Transport, execute: SyncRequest): Transport {
  return {
    ...port,
    listen(onMessage, onFailure) {
      return port.listen((message) => {
        if (
          !message ||
          typeof message !== 'object' ||
          !('type' in message) ||
          message.type !== requestType
        ) {
          return onMessage(message)
        }

        if (
          !('buffer' in message) ||
          !(message.buffer instanceof SharedArrayBuffer) ||
          message.buffer.byteLength !== capacity + headerSize ||
          !('operation' in message)
        ) {
          return onFailure(new Error('Invalid browser request'))
        }

        respond(message.buffer, message.operation, execute)
      }, onFailure)
    },
  }
}

export function atomicsRequest(port: Transport, timeoutMs: number): SyncRequest {
  let buffer = new SharedArrayBuffer(headerSize + capacity)

  return (operation) => {
    const state = new Int32Array(buffer, 0, 1)
    Atomics.store(state, 0, waiting)

    port.post({ type: requestType, buffer, operation })
    Atomics.wait(state, 0, waiting, timeoutMs)

    const length = Atomics.compareExchange(state, 0, waiting, expired)
    if (length === waiting) {
      // A late host write must never touch a subsequent request's payload.
      buffer = new SharedArrayBuffer(headerSize + capacity)
      throw new DOMException('Browser operation timed out', 'TimeoutError')
    }

    if (length === overflow) throw new RangeError('Browser response exceeds 64 KiB')

    const data = new Uint8Array(buffer, headerSize, length)
    const result: Reply = JSON.parse(decoder.decode(data.slice()))

    if ('error' in result) {
      const error = new Error(result.error)
      error.name = result.name
      throw error
    }

    return result.value
  }
}
