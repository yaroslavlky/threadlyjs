import { expect, test } from 'vitest'
import { validTree } from '../../packages/browser/src/detached-host.js'
import { createProxyRegistry } from '../../packages/browser/src/proxy/host.js'

const root = { parent: -1, tag: 'div', exposed: true, content: [['class', 'safe']] }
const child = { parent: 0, tag: '#text', exposed: false, content: 'hello' }

test('materialization rejects malformed or active content before calling page APIs', () => {
  const page = { defaultView: {} } as Document
  const host = createProxyRegistry(page, { allowWrites: true }, 32)
  const reader = createProxyRegistry(page, { allowWrites: false }, 32)
  const operation = { kind: 'proxy', id: 1, action: 'materialize', nodes: [root, child] } as const
  expect(validTree([root, child])).toBe(true)
  expect(() => reader.execute({ ...operation, nodes: [root, child] })).toThrow(/writes/)
  for (const nodes of [
    [],
    [{ ...root, parent: 0 }],
    [root, { ...child, parent: 1 }],
    [root, child, { ...child, parent: 1 }],
    [root, { ...root, tag: '#fragment', parent: 0, content: [] }],
    [root, { ...root, parent: 0, tag: 'script' }],
    [root, { ...root, parent: 0, tag: 'custom-element' }],
    [root, { ...root, parent: 0, content: [['is', 'custom-element']] }],
    [{ ...root, content: [['src', '/track']] }],
    [{ ...root, content: [['onClick', 'bad()']] }],
    [{ ...root, content: [['style', 'background:url(/track)']] }],
    [{ ...root, content: [['id', {}]] }],
    [root, ...Array.from({ length: 33 }, (_, parent) => ({ ...root, parent }))],
  ]) {
    expect(() => host.execute({ ...operation, nodes })).toThrow(/detached DOM content/)
  }
})
