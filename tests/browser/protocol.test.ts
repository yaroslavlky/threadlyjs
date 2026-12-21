import type { Transport } from '@threadlyjs/scheduler'
import { expect, test } from 'vitest'
import { atomicsRequest, withDom } from '../../packages/browser/src/atomics.js'
import { isOperation, requestType } from '../../packages/browser/src/protocol.js'

test('the protocol rejects arbitrary property access, calls and invalid references', () => {
  for (const operation of [
    null,
    { kind: 'get', property: 'cookie' },
    { kind: 'get', property: 'constructor', id: 0 },
    { kind: 'call', method: 'getAttribute', id: -1, name: 'lang' },
    { kind: 'call', method: 'getAttribute', id: 0, name: {} },
    { kind: 'call', method: 'setAttribute', id: 0, name: 'lang' },
    { kind: 'call', method: 'write', selector: 'p' },
    { kind: 'get', property: 'textContent', id: -1 },
    { kind: 'get', property: 'tagName', id: 1.1 },
    { kind: 'set', property: 'textContent', id: 0, value: {} },
  ]) {
    expect(isOperation(operation)).toBe(false)
  }
})

test('a late operation after timeout cannot overwrite the next reply', () => {
  let receive: (message: unknown) => void
  let delayed: unknown
  const executed: string[] = []

  const port: Transport = {
    post(message) {
      if (!delayed) {
        delayed = message
        return
      }

      receive(delayed)
      receive(message)
    },
    listen(listener) {
      receive = listener
      return () => {}
    },
    async terminate() {},
  }

  const host = withDom(port, (operation) => {
    executed.push(operation.kind)
    return 'current'
  })
  host.listen(
    () => {},
    (error) => {
      throw error
    },
  )

  const request = atomicsRequest(port, 1)

  expect(() => request({ kind: 'set', property: 'textContent', id: 0, value: 'old' })).toThrow(
    'timed out',
  )
  expect(request({ kind: 'get', property: 'title' })).toBe('current')
  expect(executed).toEqual(['get'])
})

test('the transport passes task frames through and rejects malformed buffers', () => {
  const messages: unknown[] = []
  const errors: Error[] = []

  const port: Transport = {
    post() {},
    listen(onMessage) {
      onMessage({ type: 'ready' })
      onMessage({ type: requestType, buffer: new SharedArrayBuffer(4), operation: null })
      return () => {}
    },
    async terminate() {},
  }

  withDom(port, () => null).listen(
    (message) => messages.push(message),
    (error) => errors.push(error),
  )

  expect(messages).toEqual([{ type: 'ready' }])
  expect(errors[0]?.message).toBe('Invalid browser request')
})
