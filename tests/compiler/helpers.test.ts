import { SourceMap } from 'node:module'
import { describe, expect, it } from 'vitest'
import { compile, ThreadlyCompileError } from '../../packages/compiler/src/index.js'
import { filename, transform, worker } from './fixture.js'

describe('same-module worker functions', () => {
  it('shares reachable declarations in source order without copying sibling initializers', () => {
    const source = `
      import { thread as run } from '@threadlyjs/core'
      import { normalize as clean, unused } from './format.js'

      export function format(n: number) { return clean(double(n)) }
      const host = initPage(), double = ((n: number) => 2 * n) satisfies Function
      const local = format(2)
      const first = run((n: number) => format(n) + double(n))
      const second = run(format)
    `
    const { code, workerCode } = transform(source)
    expect(code).toContain('const local = format(2)')
    expect(code).toContain('initPage()')
    expect(code.match(/"task\d+_\w+", \[\]/g)).toHaveLength(2)
    expect(workerCode).toContain("import { normalize as clean } from './format.js'")
    expect(workerCode).not.toMatch(/initPage|unused|export function/)
    expect(workerCode.match(/function format\(/g)).toHaveLength(1)
    expect(workerCode.match(/const double =/g)).toHaveLength(1)
    expect(workerCode.indexOf('function format')).toBeLessThan(workerCode.indexOf('const double'))
    expect(workerCode.indexOf('const double')).toBeLessThan(workerCode.indexOf('_expose('))
    expect(transform(source).workerCode).toBe(workerCode)
  })

  it('keeps cyclic dependencies on a snapshot inside each factory', () => {
    const { code, workerCode } = transform(`
      import { thread } from '@threadlyjs/core'
      const base = 1
      function even(n) { return n ? odd(n - 1) : base }
      const odd = function(n) { return n ? even(n - 1) : 0 }
      const first = thread(even)
      const second = thread(n => odd(n) + even(n) + base)
    `)

    expect(code.match(/\[base\]/g)).toHaveLength(2)
    expect(workerCode.match(/function even\(/g)).toHaveLength(2)
    expect(workerCode.match(/const odd = function/g)).toHaveLength(2)
    expect(workerCode.indexOf('function even')).toBeGreaterThan(workerCode.indexOf('_expose('))
  })

  it('hoists functions but leaves registered entries and shadowed names intact', () => {
    const { code, workerCode } = transform(`
      import { thread, entry } from '@threadlyjs/core'
      import { saved } from './entries.js'
      const registered = entry(url, 'key')
      thread(registered)
      thread(entry(url, 'other'))
      thread(saved)
      const task = thread(read)
      function read(n = 2) { return n }
      function make(read) { return thread(read) }
    `)

    expect(code).toContain('thread(registered)')
    expect(code).toContain("thread(entry(url, 'other'))")
    expect(code).toContain('thread(saved)')
    expect(code).toContain('return thread(read)')
    expect(workerCode).toContain('function read(n = 2)')
    expect(workerCode).not.toContain('entries.js')
  })

  it('retains the original read of a named const inside a component', () => {
    const { code, workerCode } = transform(`
      import { useThread } from '@threadlyjs/react'
      const search = query => query.trim()
      function App() { return useThread(search) }
    `)
    expect(code).toContain('captures: (search, [])')
    expect(workerCode).toContain('const search = query => query.trim()')
  })

  it('keeps a helper passed to user code local to that factory', () => {
    const { workerCode } = transform(`
      import { thread } from '@threadlyjs/core'
      const square = n => n * n
      const run = thread(rows => rows.map(square))
    `)
    expect(workerCode).toMatch(/=> \{\s+const square =/)
  })

  it('preserves the original location of a copied function body', () => {
    const { workerCode, workerMap } = transform(
      "import { thread } from '@threadlyjs/core'\nfunction check() {\n  throw Error()\n}\nthread(check)",
    )
    const lines = workerCode.split('\n')
    const line = lines.findIndex((text) => text.includes('throw'))
    const map = new SourceMap({
      ...workerMap,
      file: 'worker.mjs',
      sourceRoot: '',
      sourcesContent: workerMap.sourcesContent ?? [],
    })
    expect(map.findEntry(line, lines[line]!.indexOf('throw'))).toMatchObject({
      originalSource: filename,
      originalLine: 2,
      originalColumn: 2,
    })
  })

  it('uses the same helper for tasks, actor methods, hooks and reducers', () => {
    const { code, workerCode } = transform(`
      import { actor, thread } from '@threadlyjs/core'
      import { useThread, useThreadMemo, useThreadReducer } from '@threadlyjs/react'
      function add(x, y) { return x + y }
      const sum = thread(add)
      const counter = actor(class { increment(x) { return add(x, 1) } })
      function App(x) {
        useThread(add)
        useThreadMemo(() => add(x, 1), [x])
        useThreadReducer(add, 0)
      }
    `)
    expect(code).toContain('captures: [x]')
    expect(workerCode.match(/function add\(/g)).toHaveLength(1)
    expect(workerCode).toContain('return add(x, 1)')
    expect(workerCode).toContain('_hookReducer(() => add)')
    expect(workerCode).toContain('_hookTask(() => add)')
  })

  it('binds the DOM before helpers, including their default parameters', () => {
    const source = `
      import { thread } from '@threadlyjs/core'
      const prefix = 'Title '
      const read = (title = document.title) => prefix + title
      const run = thread(() => read())
    `
    expect(() => transform(source)).toThrow('Unknown worker binding "document"')
    const result = compile(source, filename, worker, { dom: true })!
    expect(result.code).toContain('[prefix], _createDomBridge')
    expect(result.workerCode).toMatch(/const document = _getDom\(.*\).document;\s+const read =/)
  })

  it('reports the offending source reference and its dependency chain', () => {
    const source = [
      "import { thread } from '@threadlyjs/core'",
      'let step = 2',
      'function term(n) { return n * step }',
      'const count = n => term(n)',
      'const query = count',
      'thread(n => query(n))',
    ].join('\n')
    expect(() => transform(source)).toThrow(ThreadlyCompileError)
    expect(() => transform(source)).toThrow(
      /example\.ts:3:31: Cannot capture "step".*binding is mutable.*explicit argument.*thread -> query -> count -> term -> step/,
    )
  })

  it.each([
    ['thread(f); const f = () => 1', 'Initialize it before'],
    ['thread(() => f()); function f() { return g() }; const g = () => 1', 'Cannot capture "g"'],
    ['const f = () => x; thread(f); const x = 1', 'Cannot capture "x"'],
    ['function f() {}; f = other; thread(f)', 'Cannot capture "f"'],
    ['function f() { return f.cache }; f.cache = 1; thread(f)', 'properties of function "f"'],
    ['function* f() { yield 1 }; thread(f)', 'Generator tasks'],
    ['function f() { return import("./x") }; thread(f)', 'Dynamic imports'],
    ['function f() { return thread(() => 1) }; thread(f)', 'Cannot use "thread"'],
    ['const f = () => this; thread(f)', 'lexical this'],
    ['const f = () => state.count++; thread(f)', 'not atomic'],
    [
      'function f() { let x = 1; const g = () => x; return thread(() => g()) }',
      'Cannot capture "g"',
    ],
    ['const x = 1; function f() { return x }; { const x = 2; thread(f) }', 'shadowed binding'],
    ['const f = () => page; useThread(f)', 'React belongs on the host'],
    ['const f = () => document; actor(class { read() { return f() } })', 'Unknown worker binding'],
  ])('checks transitive dependencies in %s', (body, reason) => {
    expect(() =>
      transform(`
      import { thread, shared, actor } from '@threadlyjs/core'
      import { useThread } from '@threadlyjs/react'
      import { page } from 'react'
      const state = shared({ count: 0 })
      ${body}
    `),
    ).toThrow(reason)
  })
})
