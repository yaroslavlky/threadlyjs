import { describe, expect, it } from 'vitest'
import { compile } from '../../packages/compiler/src/index.js'
import { filename, transform, worker } from './fixture.js'

describe('same-module worker function aliases', () => {
  it('shares callable aliases across tasks, actor methods and React callbacks', () => {
    const { code, workerCode } = transform(`
      import { actor, entry, thread } from '@threadlyjs/core'
      import { useThread, useThreadReducer } from '@threadlyjs/react'
      import { saved } from './entries.js'
      const first = add, alias = (first as typeof add), unrelated = initPage()
      function add(x, y) { return x + y }
      thread(alias)
      thread(x => alias(x, 1))
      actor(class { increment(x) { return alias(x, 1) } })
      function App() { useThread(alias); useThreadReducer(alias, 0) }
      function other(alias) { return thread(alias) }
      const registered = entry(url, 'key')
      const registeredAlias = registered
      const savedAlias = saved
      thread(registeredAlias)
      thread(savedAlias)
    `)

    expect(code).toContain('return thread(alias)')
    expect(code).toContain('thread(registeredAlias)')
    expect(code).toContain('thread(savedAlias)')
    expect(code).toContain('captures: (alias, [])')
    expect(workerCode).toMatch(/const first = add;\s+const alias = first as typeof add;/)
    expect(workerCode.indexOf('const alias')).toBeLessThan(workerCode.indexOf('_expose('))
    expect(workerCode.match(/function add\(/g)).toHaveLength(1)
    expect(workerCode).not.toMatch(/initPage|entries\.js/)
  })

  it('keeps an escaping alias and its target local without changing their identity', () => {
    const { workerCode } = transform(`
      import { thread } from '@threadlyjs/core'
      const square = n => n * n
      const alias = square
      thread(rows => rows.map(alias))
      thread(n => alias(n))
    `)

    const [module, factories] = workerCode.split('_expose(')
    expect(module).toMatch(/const square = .*;\s+const alias = square;/)
    expect(factories).toMatch(/const square = .*;\s+const alias = square;/)
  })

  it('keeps a DOM alias in its task factory and out of unsupported entries', () => {
    const source = `
      import { thread } from '@threadlyjs/core'
      const readTitle = (title = document.title) => title
      const alias = readTitle
      thread(alias)
    `

    expect(() => transform(source)).toThrow(/Unknown worker binding "document".*alias -> readTitle/)
    const { workerCode } = compile(source, filename, worker, { dom: true })!
    expect(workerCode).toMatch(
      /const document = .*;\s+const readTitle = .*;\s+const alias = readTitle;/,
    )
  })

  it('reserves alias target names when a block capture shadows the target', () => {
    const { workerCode } = transform(`
      import { thread } from '@threadlyjs/core'
      const step = 2
      const increment = () => step
      const alias = increment
      {
        const increment = 10
        thread(() => alias() + increment)
      }
    `)

    expect(workerCode).toMatch(/const alias = increment;\s+\{\s+const increment = _increment;/)
  })

  it.each([
    ['const alias = f; const f = () => 1; thread(alias)', /Initialize "f" before alias "alias"/],
    ['const f = () => 1; thread(alias); const alias = f', /Initialize it before the thread call/],
    ['const a = b; const b = a; thread(a)', /Initialize "b" before alias "a"/],
    ['const a = a; thread(a)', /Initialize "a" before alias "a"/],
    ['function f() {} let alias = f; thread(alias)', /immutable module function/],
    ['let f = () => 1; const alias = f; thread(alias)', /immutable module function.*alias -> f/],
    ['function f() {} const alias = f; thread(() => alias.prop)', /properties of function "alias"/],
    [
      'function f() {} const alias = f; thread(() => { alias = f })',
      /Cannot write to outer binding "alias"/,
    ],
    ['function* f() {} const alias = f; thread(alias)', /Generator tasks are unsupported/],
    [
      'const x = 1; function f() { return x }; const alias = f; { const x = 2; thread(alias) }',
      /shadowed binding/,
    ],
  ])('rejects invalid alias use in %s', (body, reason) => {
    expect(() => transform(`import { thread } from '@threadlyjs/core'; ${body}`)).toThrow(reason)
  })
})

it.each([
  'const local = alias; const again = local; return again.value',
  'let local; local = alias; return local.value',
  'const { value } = alias; return value',
  'let value; ({ value } = alias); return value',
])('rejects reading host properties through %s', (body) => {
  expect(() =>
    transform(`
    import { thread } from '@threadlyjs/core'
    function f() {}
    f.value = 5
    const alias = f
    thread(() => { ${body} })
  `),
  ).toThrow(/properties of function/)
})
