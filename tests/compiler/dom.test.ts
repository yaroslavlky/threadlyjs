import { describe, expect, it } from 'vitest'
import {
  compile,
  ThreadlyCompileError,
  type CompileOptions,
} from '../../packages/compiler/src/index.js'
import { parseModule } from '../../packages/compiler/src/module.js'
import { filename, worker } from './fixture.js'

const browser = '@threadlyjs/browser'

function extract(source: string, options: CompileOptions = { dom: true }) {
  const result = compile(source, filename, worker, options)
  if (!result) throw new Error('Expected an extracted worker')

  return result
}

function browserImport(code: string, name: string) {
  const { program } = parseModule(code, filename)

  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== browser) continue

    for (const specifier of statement.specifiers) {
      if (
        specifier.type === 'ImportSpecifier' &&
        specifier.imported.type === 'Identifier' &&
        specifier.imported.name === name
      ) {
        return specifier.local.name
      }
    }
  }

  throw new Error('Missing browser import ' + name)
}

describe('opt-in DOM access in inline tasks', () => {
  it.each(['window', 'document'])('preserves diagnostics for %s unless enabled', (name) => {
    const source = `import { thread } from '@threadlyjs/core'
      export const read = thread(() => ${name})`

    for (const options of [undefined, { dom: false }]) {
      const run = () => compile(source, filename, worker, options)

      expect(run).toThrow(ThreadlyCompileError)
      expect(run).toThrow(`Unknown worker binding "${name}"`)
      expect(run).toThrow(/\/src\/example\.ts:2:\d+:/)
    }

    const { code, workerCode } = extract(source)
    const bridge = browserImport(code, 'createDomBridge')
    const getDom = browserImport(workerCode, 'getDom')

    expect(code).toContain(', ' + bridge + ')')
    expect(code).not.toContain(bridge + '(')
    expect(code).not.toContain('getDom')
    expect(workerCode).toContain(getDom + '(')
    expect(workerCode).not.toContain('createDomBridge')
  })

  it('keeps ordinary captures separate from shorthand DOM values in an aliased task', () => {
    const { code, workerCode } = extract(`
      import { thread as run } from '@threadlyjs/core'

      const prefix = 'Title '
      const scale = 2
      export const calculate = run((value: number) => scale * value)
      export const read = run(function read() {
        const fields = { window, document }
        return prefix + fields.window.location.href + fields.document.title
      })
    `)

    const getDom = browserImport(workerCode, 'getDom')

    expect(code).toContain('[scale]')
    expect(code).toContain('[prefix]')
    expect(code).not.toContain('document.title')
    expect(workerCode).toContain('scale * value')
    expect(workerCode).toMatch(/\bwindow\s*=/)
    expect(workerCode).toMatch(/\bdocument\s*=/)
    expect(workerCode.indexOf(getDom + '(')).toBeGreaterThan(workerCode.indexOf('scale * value'))
    expect(workerCode).toMatch(/\{\s*window,\s*document\s*\}/)
  })

  it('binds a free default argument outside the body that shadows it', () => {
    const { workerCode } = extract(`
      import { thread } from '@threadlyjs/core'

      export const read = thread(function read(title = document.title) {
        const document = { title: 'local' }
        return title + document.title
      })
    `)

    const getDom = browserImport(workerCode, 'getDom')

    expect(workerCode).toContain(getDom + '(')
    expect(workerCode).toContain('function read(title = document.title)')
    expect(workerCode.indexOf(getDom + '(')).toBeLessThan(workerCode.indexOf('function read('))
  })

  it('keeps a captured document binding when only window is free', () => {
    const { code, workerCode } = extract(`
      import { thread } from '@threadlyjs/core'

      const document = 'page '
      export const read = thread(() => document + window.location.href)
    `)

    expect(code).toContain('[document]')
    expect(workerCode).toContain(browserImport(workerCode, 'getDom') + '(')
    expect(workerCode).toContain('document + window.location.href')
  })

  it('keeps permissions and element limits on the host', () => {
    const dom = { allowWrites: true, cookies: true, storage: true, maxElements: 7 }
    const { code, workerCode } = extract(
      `
      import { thread } from '@threadlyjs/core'

      export const write = thread((value: string) => {
        const element = document.querySelector('output')
        if (element) element.textContent = value
      })
    `,
      { dom },
    )

    expect(code).toContain(browserImport(code, 'createDomBridge') + '(')
    expect(workerCode).toContain('element.textContent = value')

    for (const [key, value] of Object.entries(dom)) {
      expect(code).toMatch(new RegExp(`["']?${key}["']?\\s*:\\s*${value}\\b`))
      expect(workerCode).not.toContain(key)
    }
  })

  it.each([
    'thread((window, document) => window.name + document.title)',
    'thread(() => { const document = { title: "local" }; return document.title })',
    'const window = 7; thread(() => window + 1)',
    'import { document } from "./data.js"; thread(() => document.title)',
    'thread((value) => ({ window: value.document, document: value.window }))',
    'thread(({ document: title, window: name }) => title + name)',
    'thread((title: typeof document.title): typeof window.name => title)',
    'const title = document.title; thread(() => 42)',
    'function local(thread) { thread(() => window.name) }; thread(() => 42)',
  ])('does not inject a browser dependency for %s', (body) => {
    const { code, workerCode } = extract(`import { thread } from '@threadlyjs/core'\n${body}`)

    expect(code).not.toContain(browser)
    expect(workerCode).not.toContain(browser)
  })

  it.each([
    ['window = {}', 'window'],
    ['document++', 'document'],
    ['({ current: document } = {})', 'document'],
    ['for (window of []) {}', 'window'],
  ])('rejects assignments to DOM bindings in %s', (statement, name) => {
    const source = `
      import { thread } from '@threadlyjs/core'
      thread(() => { ${statement} })
    `

    expect(() => extract(source)).toThrow(`Cannot write to outer binding "${name}"`)
  })

  it.each([
    ['let document = 1; thread(() => document)', 'Cannot capture "document"'],
    [
      'import type { document } from "./data.js"; thread(() => document)',
      'Type-only import "document"',
    ],
    ['thread(() => navigator.language)', 'Unknown worker binding "navigator"'],
    ['actor(class { read() { return document.title } })', 'Unknown worker binding "document"'],
    ['useThread(() => window.name)', 'Unknown worker binding "window"'],
    ['useThreadMemo(() => document.title, [])', 'Unknown worker binding "document"'],
    ['useThreadReducer(() => window.name, 0)', 'Unknown worker binding "window"'],
  ])('keeps other binding restrictions in a mixed module with %s', (body, reason) => {
    const source = `
      import { actor, thread } from '@threadlyjs/core'
      import { useThread, useThreadMemo, useThreadReducer } from '@threadlyjs/react'

      export const read = thread(() => window.location.href)
      ${body}
    `

    expect(() => extract(source)).toThrow(reason)
  })
})

describe('dynamic DOM proxy in inline tasks', () => {
  it('resolves dynamic members on the page and keeps proxy settings on the host', () => {
    const source = `
      import { thread } from '@threadlyjs/core'

      const label = 'Press'
      export const render = thread((key: string) => {
        const button = document.createElement('button')
        button.textContent = label
        document.body.appendChild(button)

        const value = window.getComputedStyle(button)[key]
        return [value, window.document!.querySelectorAll('button').length]
      })
    `

    const { code, workerCode } = extract(source, { dom: { allowWrites: true } })

    expect(code).toContain(browserImport(code, 'createDomBridge') + '(')
    expect(code).toMatch(/allowWrites["']?\s*:\s*true/)
    expect(code).toContain('[label]')
    expect(workerCode).toContain(browserImport(workerCode, 'getDom') + '(')
    expect(workerCode).toContain('window.getComputedStyle(button)[key]')
    expect(workerCode).toContain('querySelectorAll')
    expect(workerCode).not.toContain('allowWrites')
  })

  it('uses the proxy for both forms of the DOM opt-in', () => {
    const source = `
      import { thread } from '@threadlyjs/core'

      export const count = thread(() => document.querySelectorAll('button').length)
    `

    for (const dom of [true, {}, { maxElements: 8 }]) {
      const { code, workerCode } = extract(source, { dom })

      expect(code).toContain(browserImport(code, 'createDomBridge'))
      expect(workerCode).toContain('document.querySelectorAll')
    }
  })

  it('does not inject a proxy for shadowed globals or type references', () => {
    const { code, workerCode } = extract(
      `
      import { thread } from '@threadlyjs/core'

      const document = { custom: 'local' }
      export const read = thread((window: { name: string }): typeof window.name => window.name + document.custom)
    `,
      { dom: { allowWrites: true } },
    )

    expect(code).not.toContain(browser)
    expect(workerCode).not.toContain(browser)
  })

  it('decides access from the same snapshot used for generation', () => {
    const source = "import { thread } from '@threadlyjs/core'; thread(() => document.forms)"
    let reads = 0

    const { code } = extract(source, {
      dom: {
        get allowWrites() {
          reads++
          return true
        },
      },
    })

    expect(reads).toBe(1)
    expect(code).toMatch(/allowWrites["']?\s*:\s*true/)
  })

  it('does not grant writes from an inherited property', () => {
    const source = "import { thread } from '@threadlyjs/core'; thread(() => document.forms)"
    const dom = Object.create({ allowWrites: true })

    const { code, workerCode } = extract(source, { dom })

    expect(code).not.toContain('allowWrites')
    expect(workerCode).toContain('document.forms')
  })
})

describe('DOM configuration and diagnostics', () => {
  it.each(['proxy', 'facade'])('rejects the obsolete DOM mode %s', (mode) => {
    const source = "import { thread } from '@threadlyjs/core'; thread(() => document.title)"
    const dom = { mode, allowWrites: true }

    expect(() => extract(source, { dom })).toThrow('Invalid DOM permission: mode')
  })

  it('passes the event grant to the host without installing worker globals', () => {
    const source =
      "import { thread } from '@threadlyjs/core'; thread(() => window.requestAnimationFrame(() => {}))"
    const { code, workerCode } = extract(source, { dom: { events: true } })

    expect(code).toMatch(/events["']?\s*:\s*true/)
    expect(workerCode).toContain('window.requestAnimationFrame')
  })

  it('keeps generated identifiers distinct from user captures', () => {
    const { code, workerCode } = extract(`
      import { thread } from '@threadlyjs/core'

      function make() {
        const _domHandle = 1
        const _getDom = 2
        const _createDomBridge = 3

        return thread(() => [_domHandle, _getDom, _createDomBridge, document.title])
      }
    `)

    expect(browserImport(code, 'createDomBridge')).not.toBe('_createDomBridge')
    expect(browserImport(workerCode, 'getDom')).not.toBe('_getDom')
    expect(() => parseModule(workerCode, filename)).not.toThrow()
  })

  it.each([
    { unknown: true },
    { events: 'yes' },
    { allowWrites: 'yes' },
    { cookies: 1 },
    { maxElements: 0 },
    { maxElements: 2.5 },
    'true',
    [],
  ])('rejects invalid DOM settings %o', (dom) => {
    const source = "import { thread } from '@threadlyjs/core'; thread(() => document.title)"

    expect(() => extract(source, { dom } as CompileOptions)).toThrow(/dom/i)
  })
})
