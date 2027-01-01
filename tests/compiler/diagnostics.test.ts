import { SourceMap } from 'node:module'
import { describe, expect, it } from 'vitest'
import { ThreadlyCompileError } from '../../packages/compiler/src/index.js'
import { filename, transform } from './fixture.js'

describe('source maps and diagnostics', () => {
  it('maps extracted function lines to the input', () => {
    const source =
      "import { thread } from '@threadlyjs/core'\nconst run = thread(() => {\n  throw new Error('failed')\n})\n"

    const result = transform(source)
    const generated = result.workerCode.split('\n')
    const line = generated.findIndex((text) => text.includes('throw'))
    const column = generated[line]?.indexOf('throw') ?? 0
    const map = new SourceMap({
      ...result.workerMap,
      file: result.workerMap.file ?? 'worker.mjs',
      sourceRoot: result.workerMap.sourceRoot ?? '',
      sourcesContent: result.workerMap.sourcesContent ?? [],
    })
    const entry = map.findEntry(line, column)
    expect(entry).toMatchObject({ originalSource: filename, originalLine: 2, originalColumn: 2 })
    expect(result.map.sourcesContent).toEqual([source])
    expect(result.workerMap.sourcesContent).toEqual([source])
  })

  it.each([
    {
      declaration: 'let limit = 10',
      read: 'limit',
      reason: 'The binding is mutable.',
      binding: 'limit',
    },
    {
      declaration: 'const options = { get limit() { return 10 } }',
      read: 'options.limit',
      reason: 'The compiler cannot snapshot this value implicitly.',
      binding: 'options',
    },
  ])('locates $binding and suggests a rewrite for a direct capture', (fixture) => {
    const source = `import { thread } from '@threadlyjs/core'
${fixture.declaration}
const allow = thread(value => value < ${fixture.read})`
    expect(() => transform(source)).toThrow(
      `${filename}:3:39: Cannot capture "${fixture.binding}". ${fixture.reason} Pass the needed cloneable data as an explicit argument instead. Dependency chain: thread -> ${fixture.binding}.`,
    )
  })

  it('suggests a dependency for host data read by useThreadMemo', () => {
    const source = `import { useThreadMemo } from '@threadlyjs/react'
function App(props: { limit: number }) {
  return useThreadMemo(() => props.limit * 2, [])
}`
    expect(() => transform(source)).toThrow(
      /Cannot capture "props".*list it in the dependency array.*useThreadMemo -> props/,
    )

    const rewritten = `import { useThreadMemo } from '@threadlyjs/react'
function App(props: { limit: number }) {
  const limit = props.limit
  return useThreadMemo(() => limit * 2, [limit])
}`
    expect(transform(rewritten).workerCode).toContain('limit * 2')
  })

  it.each([
    ['let value = 2; thread(() => value)', 'Cannot capture "value"'],
    ['let value = () => 2; thread(() => value())', 'Cannot capture "value"'],
    ['const value = { get n() { return 2 } }; thread(() => value.n)', 'Cannot capture "value"'],
    ['const value = { n: 2 }; value.n = 3; thread(() => value.n)', 'Cannot capture "value"'],
    [
      'const value = { n: 2 }; eval("value.n = 3"); thread(() => value.n)',
      'Cannot capture "value"',
    ],
    ['const value = { n: 2 }; thread(() => ++value.n)', 'Cannot capture "value"'],
    [
      'const value = { n: 2 }; thread(() => { ({ n: value.n } = { n: 3 }); })',
      'Cannot capture "value"',
    ],
    [
      'const value = { n: { x: 2 } }; thread(() => Object.assign(value.n, { x: 3 }))',
      'Cannot capture "value"',
    ],
    [
      'const value = { n: 2 }; const alias = value; thread(() => alias.n)',
      'Cannot capture "alias"',
    ],
    ['const value = { n: 2 }; thread(() => value)', 'Cannot capture "value"'],
    ['export const value = { n: 2 }; thread(() => value.n)', 'Cannot capture "value"'],
    ['const value = { n: 2 }; thread(() => value.toString())', 'Cannot capture "value"'],
    ['actor(class { then() {} })', 'Actor method "then" is reserved'],
    ['actor(class { dispose() {} })', 'Actor method "dispose" is reserved'],
    ['thread(() => value); const value = 2', 'Cannot capture "value"'],
    [
      'make(); const value = 2; function make() { return thread(() => value) }',
      'Cannot capture "value"',
    ],
    [
      'let value = 2; thread(() => { ({ value } = { value: 3 }) })',
      'Cannot write to outer binding "value"',
    ],
    ['thread(() => this)', 'Cannot capture lexical this'],
    ['thread(() => arguments)', 'Unknown worker binding "arguments"'],
    ['function outer() { return thread(() => new.target) }', 'Cannot capture lexical new.target'],
    ['thread(() => document.title)', 'Unknown worker binding "document"'],
    ['thread(() => import("./helper.js"))', 'Dynamic imports are unsupported'],
    ['thread(function* () { yield 1 })', 'Generator tasks are unsupported'],
    ['import "./setup.js"; thread(() => 1)', 'Move side-effect imports'],
    ['import { value } from "./example.js"; thread(() => value)', 'Cannot import the host module'],
    [
      'const value = 1; class Actor { method() { return value } }; { const value = 2; actor(Actor) }',
      'through a shadowed binding',
    ],
  ])('reports a located diagnostic for %s', (body, reason) => {
    const source = `import { thread, actor } from '@threadlyjs/core'\n${body}`
    expect(() => transform(source)).toThrow(ThreadlyCompileError)
    expect(() => transform(source)).toThrow(reason)
    expect(() => transform(source)).toThrow(/\/src\/example\.ts:2:\d+:/)
  })
})
