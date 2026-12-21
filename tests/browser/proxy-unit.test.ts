import { expect, test, vi } from 'vitest'
import { atomicsRequest, respond } from '../../packages/browser/src/atomics.js'
import { isOperation } from '../../packages/browser/src/protocol.js'
import { createProxyRegistry } from '../../packages/browser/src/proxy/host.js'
import { createProxyWindow } from '../../packages/browser/src/proxy/worker.js'

type Permissions = Parameters<typeof createProxyRegistry>[1]

function setup(permissions: Permissions = { allowWrites: false }, limit = 32) {
  const view = {
    location: { href: 'https://example.test/', assign: vi.fn() },
    localStorage: { getItem: vi.fn(), setItem: vi.fn() },
    sessionStorage: {},
    alert: vi.fn(),
  }
  const body = Object.assign(new EventTarget(), {
    textContent: 'initial',
    dataset: { status: 'loading' },
    setAttribute: vi.fn(),
    appendChild: vi.fn(),
    scrollIntoView: vi.fn(),
    contains(other: unknown) {
      return this === other
    },
  })
  const page = Object.assign(new EventTarget(), {
    defaultView: view,
    cookie: 'a=1',
    title: 'initial',
    body,
    createElement: vi.fn(),
    createElementNS: vi.fn(),
    querySelector: () => body,
    querySelectorAll: () => [body],
    value: undefined as unknown,
  })
  const host = Object.assign(view, { document: page })
  const registry = createProxyRegistry(page as unknown as Document, permissions, limit)

  // Use the real request and reply codecs. The synchronous loopback needs no worker thread.
  const request = atomicsRequest(
    {
      post(message) {
        respond(structuredClone(message), (operation) => {
          if (operation.kind !== 'proxy') throw new TypeError('Expected proxy operation')

          return registry.execute(operation)
        })
      },
    },
    1000,
  )
  const window = createProxyWindow(request) as typeof host

  return { host, page, registry, window, document: window.document }
}

test('proxy operations reject malformed frames, invalid references and excessive nesting', () => {
  const call = { kind: 'proxy', id: 1, action: 'call', key: 'querySelector', args: ['div'] }
  const cyclic: unknown[] = []
  cyclic.push(cyclic)

  expect(isOperation(call)).toBe(true)
  expect(isOperation({ ...call, args: [{ kind: 'ref', id: 0 }] })).toBe(true)

  for (const id of [-1, 0.1, '1', NaN, 2 ** 53]) {
    expect(isOperation({ ...call, id })).toBe(false)
    expect(isOperation({ ...call, args: [{ kind: 'ref', id }] })).toBe(false)
  }

  for (const changes of [
    { action: 'construct' },
    { action: 'set' },
    { key: null },
    { args: 'div' },
    { args: [() => {}] },
    { args: [{ id: 1 }] },
    { args: [{ kind: 'record', fields: [] }] },
    { args: [{ kind: 'record', fields: new Date() }] },
    { args: [{ kind: 'record', fields: { bad: { kind: 'method' } } }] },
    { args: cyclic },
    { args: Array(4097).fill(null) },
  ]) {
    expect(isOperation({ ...call, ...changes })).toBe(false)
  }
})

test('proxy identity spans property reads, method receivers, arguments and collection items', () => {
  const { window, document } = setup()
  const body = document.body

  expect(window.document === document).toBe(true)
  expect(document.defaultView === window).toBe(true)
  expect(document.querySelector() === body).toBe(true)
  expect(body.contains).toBe(body.contains)
  expect(body.contains(body)).toBe(true)
  expect(body.contains(document)).toBe(false)

  const collection = document.querySelectorAll()
  expect([...collection][0] === body).toBe(true)

  const visits: number[] = []
  collection.forEach((element, index, list) => {
    expect(element === body).toBe(true)
    expect(list === collection).toBe(true)
    visits.push(index)
  })

  expect(visits).toEqual([0])
})

test('special primitive replies survive the JSON transport without coercion', () => {
  const { document, page } = setup()

  for (const value of [undefined, null, false, true, '', '🎯', -0, NaN, Infinity, -Infinity, 4.5]) {
    page.value = value
    expect(document.value).toBe(value)
  }
})

test('option dictionaries cannot impersonate references and nested proxies resolve on the host', () => {
  const { document, page } = setup({ allowWrites: true })
  const options = {
    kind: 'ref',
    id: 0,
    targets: [document.body, { node: document }],
    optional: undefined,
  }

  document.body.scrollIntoView(options)
  const received = page.body.scrollIntoView.mock.calls[0]![0]
  expect(received).toMatchObject({ kind: 'ref', id: 0, optional: undefined })
  expect(received.targets[0]).toBe(page.body)
  expect(received.targets[1].node).toBe(page)
})

test('invocation refuses foreign references, accessors and unsupported arguments before dispatch', () => {
  const { document, page } = setup({ allowWrites: true })
  const foreign = setup().document.body
  const getter = vi.fn()
  const options = Object.defineProperty({}, 'target', { get: getter, enumerable: true })
  const array = Object.defineProperty([], 0, { get: getter, enumerable: true })
  const cycle: unknown[] = []
  cycle.push(cycle)

  for (const value of [
    foreign,
    { nodes: [foreign] },
    options,
    array,
    cycle,
    new Date(),
    () => {},
  ]) {
    expect(() => document.body.scrollIntoView(value)).toThrow()
  }

  expect(getter).not.toHaveBeenCalled()
  expect(page.body.scrollIntoView).not.toHaveBeenCalled()
})

test('argument limits bound repeated subtrees before sending data to the host', () => {
  const { document, page } = setup({ allowWrites: true })
  const entries = Array(80).fill('item')
  const rows = Array(80).fill(entries)

  expect(() => document.body.scrollIntoView({ rows })).toThrow(RangeError)
  expect(page.body.scrollIntoView).not.toHaveBeenCalled()
})

test('the object budget counts distinct non-root objects and disposal revokes saved references', () => {
  const { registry, document } = setup({ allowWrites: false }, 1)
  const body = document.body
  const contains = body.contains

  expect(document.querySelector() === body).toBe(true)
  expect(() => body.dataset).toThrow(/limit/i)
  expect(body.textContent).toBe('initial')
  expect(() => registry.resolveTarget(999)).toThrow()

  registry.clear()
  registry.clear()

  expect(() => body.textContent).toThrow()
  expect(() => contains(body)).toThrow()
  expect(() => document.title).toThrow()
})

test('read-only proxies reject writes, deletions and mutating calls, including direct host frames', () => {
  const { document, registry, page } = setup()
  const body = document.body

  expect(() => Reflect.set(body, 'textContent', 'changed')).toThrow()
  expect(() => Reflect.deleteProperty(body.dataset, 'status')).toThrow()
  expect(() => body.appendChild(body)).toThrow()
  expect(() =>
    registry.execute({
      kind: 'proxy',
      id: 1,
      action: 'set',
      key: 'title',
      value: 'changed',
    }),
  ).toThrow()

  expect(page.title).toBe('initial')
  expect(page.body.textContent).toBe('initial')
  expect(page.body.dataset.status).toBe('loading')
  expect(page.body.appendChild).not.toHaveBeenCalled()
})

test('cookie and storage permissions stay independent of general writes', () => {
  const writer = setup({ allowWrites: true })

  expect(() => writer.document.cookie).toThrow()
  expect(() => writer.window.localStorage).toThrow()
  expect(() => writer.window.sessionStorage).toThrow()

  const reader = setup({ allowWrites: false, cookies: true, storage: true })
  reader.document.cookie = 'b=2'
  reader.window.localStorage.setItem('status', 'done')

  expect(reader.page.cookie).toBe('b=2')
  expect(reader.host.localStorage.setItem).toHaveBeenCalledExactlyOnceWith('status', 'done')
  expect(() => Reflect.set(reader.document, 'title', 'changed')).toThrow()
})

test('write grants preserve live keys without exposing constructors, handlers or navigation', () => {
  const { window, page, document, host } = setup({ allowWrites: true })
  const { body } = document

  body.dataset.status = 'ready'
  expect(page.body.dataset.status).toBe('ready')
  expect(Object.keys(body.dataset)).toEqual(['status'])
  expect(Reflect.deleteProperty(body.dataset, 'status')).toBe(true)
  expect('status' in body.dataset).toBe(false)

  for (const key of ['constructor', '__proto__', 'prototype', 'eval', 'onclick']) {
    expect(() => Reflect.get(body, key)).toThrow()
    expect(() => Reflect.set(body, key, 'bad')).toThrow()
  }

  expect(() => Reflect.set(body, 'innerHTML', 'bad')).toThrow()
  expect(() => body.setAttribute('onClick', 'bad')).toThrow()
  expect(() => document.createElement('SCRIPT')).toThrow()
  expect(() => document.createElementNS('namespace', 'svg:script')).toThrow()
  expect(() => window.alert('bad')).toThrow()
  expect(() => window.location.assign('/other')).toThrow()

  expect(page.body.setAttribute).not.toHaveBeenCalled()
  expect(page.createElement).not.toHaveBeenCalled()
  expect(page.createElementNS).not.toHaveBeenCalled()
  expect(host.alert).not.toHaveBeenCalled()
  expect(host.location.assign).not.toHaveBeenCalled()
})

test('exceptional or asynchronous host results leave later calls usable', () => {
  const { document, page } = setup({ allowWrites: true })
  page.createElement.mockImplementationOnce(() => {
    throw new TypeError('Invalid element')
  })
  page.createElement.mockResolvedValueOnce('late')

  expect(() => document.createElement('div')).toThrow('Invalid element')
  expect(() => document.createElement('div')).toThrow(/asynchronous/i)
  expect(document.title).toBe('initial')
})

test('repeated window paths reuse references while reading live values', () => {
  const { host, registry } = setup()
  const execute = vi.fn(registry.execute)
  const window = createProxyWindow((operation) => {
    if (operation.kind !== 'proxy') throw new Error('Expected proxy operation')

    return execute(operation)
  }) as typeof host

  expect(window.location.href).toBe('https://example.test/')
  host.location.href = 'https://example.test/next'
  expect(window.location.href).toBe('https://example.test/next')
  expect(execute).toHaveBeenCalledTimes(3)
})
