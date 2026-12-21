import type { Transport } from '@threadlyjs/scheduler'
import { expect, test } from 'vitest'
import { atomicsRequest, withDom } from '../../packages/browser/src/atomics.js'
import { createDocument, createRegistry } from '../../packages/browser/src/dom.js'
import { isOperation, requestType } from '../../packages/browser/src/protocol.js'

test('the protocol rejects arbitrary property access, calls and invalid references', () => {
  for (const operation of [
    null,
    { kind: 'get', property: 'cookie' },
    { kind: 'get', property: 'hidden' },
    { kind: 'set', property: 'title', value: 42 },
    { kind: 'set', property: 'body', id: 0, value: '' },
    { kind: 'set', property: 'scripts', id: 0, value: '' },
    { kind: 'get', property: 'constructor', id: 0 },
    { kind: 'call', method: 'getAttribute', id: -1, name: 'lang' },
    { kind: 'call', method: 'getAttribute', id: 0, name: {} },
    { kind: 'call', method: 'getElementById', id: 0 },
    { kind: 'call', method: 'getElementById', elementId: 1 },
    { kind: 'call', method: 'setAttribute', id: 0, name: 'lang' },
    { kind: 'call', method: 'write', selector: 'p' },
    { kind: 'get', property: 'textContent', id: -1 },
    { kind: 'get', property: 'tagName', id: 1.1 },
    { kind: 'set', property: 'textContent', id: 0, value: {} },
  ]) {
    expect(isOperation(operation)).toBe(false)
  }
})

test('document state is live and hidden uses the visibility state on the wire', () => {
  const page = {
    URL: 'https://example.org/',
    readyState: 'loading',
    visibilityState: 'visible',
  }
  const registry = createRegistry(page as Document, false, 1)
  const document = createDocument((operation) => {
    if (!isOperation(operation) || operation.kind !== 'get') throw new Error('Invalid read')

    return registry.execute(operation)
  })

  expect(document.URL).toBe(page.URL)
  expect(Reflect.set(document, 'location', '/other')).toBe(false)
  expect(document.readyState).toBe('loading')
  expect(document.visibilityState).toBe('visible')
  expect(document.hidden).toBe(false)

  page.URL += '#next'
  page.readyState = 'complete'
  page.visibilityState = 'hidden'

  expect(document.URL).toBe(page.URL)
  expect(document.readyState).toBe('complete')
  expect(document.visibilityState).toBe('hidden')
  expect(document.hidden).toBe(true)
})

test('head, body and ID lookups share a limit and missing nodes consume no slots', () => {
  const page = {
    head: null as object | null,
    body: null as object | null,
    getElementById: (id: string) => (id === 'main' ? page.body : null),
  }
  const registry = createRegistry(page as unknown as Document, false, 1)
  const head = { kind: 'get', property: 'head' } as const
  const body = { kind: 'get', property: 'body' } as const
  const byId = { kind: 'call', method: 'getElementById', elementId: 'main' } as const

  for (const operation of [head, body, byId]) {
    expect(isOperation(operation)).toBe(true)
    expect(registry.execute(operation)).toBeNull()
  }

  page.head = {}
  page.body = {}

  expect(registry.execute(byId)).toBe(0)
  expect(registry.execute(body)).toBe(0)
  expect(() => registry.execute(head)).toThrow('Browser element limit exceeded')

  page.body = {}
  expect(() => registry.execute(byId)).toThrow('Browser element limit exceeded')
})

test('script snapshots share element identities and retain no partial result at the limit', () => {
  const first = {}
  const second = {}
  const scripts = [first, second]
  const page = { scripts, documentElement: {}, querySelector: () => second } as unknown as Document
  const registry = createRegistry(page, false, 2)
  const read = { kind: 'get', property: 'scripts' } as const

  expect(isOperation(read)).toBe(true)
  expect(registry.execute({ kind: 'get', property: 'documentElement' })).toBe(0)
  expect(() => registry.execute(read)).toThrow('Browser element limit exceeded')

  expect(registry.execute({ kind: 'call', method: 'querySelector', selector: '#second' })).toBe(1)

  scripts.shift()
  expect(registry.execute(read)).toEqual([1])

  scripts.pop()
  expect(registry.execute(read)).toEqual([])
})

test('an oversized script reply consumes no registry slots', () => {
  const scripts = Array.from({ length: 16000 }, () => ({}))
  const page = { scripts, documentElement: {} } as unknown as Document
  const registry = createRegistry(page, false, scripts.length)

  expect(() => registry.execute({ kind: 'get', property: 'scripts' })).toThrow('64 KiB')
  expect(registry.execute({ kind: 'get', property: 'documentElement' })).toBe(0)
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

test('title writes require the host grant and share live state with other readers', () => {
  const page = { title: 'Initial' } as Document
  const writer = createRegistry(page, true, 1)
  const reader = createRegistry(page, false, 1)
  const update = { kind: 'set', property: 'title', value: 'Updated' } as const

  expect(isOperation(update)).toBe(true)
  expect(() => reader.execute(update)).toThrow('Browser writes are disabled')
  expect(page.title).toBe('Initial')

  writer.execute(update)

  expect(reader.execute({ kind: 'get', property: 'title' })).toBe('Updated')
})
