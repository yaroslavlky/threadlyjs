import type { Transport } from '@threadlyjs/scheduler'
import { expect, test } from 'vitest'
import { atomicsRequest, withDom } from '../../packages/browser/src/atomics.js'
import { isOperation, requestType } from '../../packages/browser/src/protocol.js'
import { createProxyRegistry } from '../../packages/browser/src/proxy/host.js'
import { createProxyWindow } from '../../packages/browser/src/proxy/worker.js'

function open(page: object, allowWrites = false, limit = 32) {
  const view = { document: page }
  Object.assign(page, { defaultView: view })
  const registry = createProxyRegistry(page as Document, { allowWrites }, limit)

  const window = createProxyWindow((operation) => {
    if (!isOperation(operation) || operation.kind !== 'proxy') throw new Error('Invalid read')

    return registry.execute(operation)
  }) as Window

  return window.document
}

test('the protocol accepts only proxy and event operations', () => {
  for (const operation of [
    null,
    { kind: 'get', property: 'title' },
    { kind: 'set', property: 'title', value: 'Changed' },
    { kind: 'call', method: 'querySelector', selector: 'div' },
  ]) {
    expect(isOperation(operation)).toBe(false)
  }
})

test('document properties reflect changes to page state', () => {
  const page = {
    URL: 'https://example.org/',
    readyState: 'loading',
    visibilityState: 'visible',
    hidden: false,
  }
  const document = open(page)

  expect(document.URL).toBe(page.URL)
  expect(() => Reflect.set(document, 'location', '/other')).toThrow()
  expect(document.readyState).toBe('loading')
  expect(document.visibilityState).toBe('visible')
  expect(document.hidden).toBe(false)

  page.URL += '#next'
  page.readyState = 'complete'
  page.visibilityState = 'hidden'
  page.hidden = true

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
  const document = open(page, false, 1)
  expect(document.head).toBeNull()
  expect(document.body).toBeNull()
  expect(document.getElementById('main')).toBeNull()

  page.head = {}
  page.body = {}

  expect(document.getElementById('main') === document.body).toBe(true)
  expect(() => document.head).toThrow(RangeError)

  page.body = {}
  expect(() => document.getElementById('main')).toThrow(RangeError)
})

test('a live script collection resolves items on demand and preserves element identity', () => {
  const second = {}
  const scripts = [{}, second]
  const document = open({ scripts, querySelector: () => second }, false, 2)
  const collection = document.scripts

  expect(collection[1] === document.querySelector('#second')).toBe(true)
  expect(() => collection[0]).toThrow(RangeError)

  scripts.shift()
  expect(collection[0] === document.querySelector('#second')).toBe(true)

  scripts.pop()
  expect(collection.length).toBe(0)
})

test('a large collection only consumes a slot for each accessed item', () => {
  const scripts = Array.from({ length: 16000 }, () => ({}))
  const document = open({ scripts }, false, 2)

  expect(document.scripts.length).toBe(16000)
  expect(typeof document.scripts[15999]).toBe('object')
  expect(() => document.scripts[0]).toThrow(RangeError)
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
    executed.push(operation.action)
    return 'current'
  })
  host.listen(
    () => {},
    (error) => {
      throw error
    },
  )

  const request = atomicsRequest(port, 1)

  const write = { kind: 'proxy', action: 'set', key: 'title', id: 1, value: 'old' } as const
  expect(() => request(write)).toThrow('timed out')
  expect(request({ kind: 'proxy', action: 'get', key: 'title', id: 1 })).toBe('current')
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
  const page = { title: 'Initial' }
  const writer = open(page, true)
  const reader = open(page)

  expect(() => {
    reader.title = 'Denied'
  }).toThrow('Browser writes are disabled')
  expect(page.title).toBe('Initial')

  writer.title = 'Updated'
  expect(reader.title).toBe('Updated')
})
