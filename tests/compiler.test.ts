import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { SourceMap } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compile, ThreadlyCompileError } from '../packages/compiler/src/index.js'

const filename = '/src/example.ts'
const worker = './example.ts?threadly&worker'

function transform(source: string) {
  const result = compile(source, filename, worker)
  if (!result) throw new Error('Expected an extracted worker')
  return result
}

describe('entry extraction', () => {
  it('resolves named aliases and lexical scopes while keeping explicit entries intact', () => {
    const source = `
      import { thread as run } from 'threadly'
      import type { thread } from 'threadly'
      const existing = run({ id: 'existing' })
      function local(run: (value: () => number) => void) { run(() => 123) }
      const input = -2, multiplier = input * 3
      export const calculate = run((n: number = multiplier) => ({ multiplier, n }))
    `

    const result = transform(source)

    expect(result.code).toContain('from "./example.ts?threadly&worker"')
    expect(result.code).toContain('run({')
    expect(result.code).toContain('run(() => 123)')

    const revision = createHash('sha256').update(source).digest('hex').slice(0, 12)
    expect(result.code).toContain(`_bindTask(_threadlyWorker, "task0_${revision}", [multiplier])`)
    expect(result.workerCode).toContain(`task0_${revision}: multiplier => (n: number = multiplier)`)
    expect(result.workerCode).toContain('multiplier,')
    expect(result.workerCode).not.toContain('local')

    expect(transform(source)).toEqual(result)
    expect(transform(source + '// edit').workerCode).not.toContain(`task0_${revision}:`)
  })

  it('ignores modules without directly imported API calls', () => {
    expect(compile('const thread = (n: number) => n; thread(1)', filename, worker)).toBeNull()
    expect(
      compile("import { thread } from './threadly'; thread(() => 1)", filename, worker),
    ).toBeNull()
    expect(
      compile("import type { thread } from 'threadly'; type T = typeof thread", filename, worker),
    ).toBeNull()
    expect(
      compile("import { thread } from 'threadly'; thread({ id: 'x' })", filename, worker),
    ).toBeNull()
    expect(
      compile("import { actor } from 'threadly'; actor({ id: 'x' })", filename, worker),
    ).toBeNull()
  })

  it('preserves recursion, async bodies and referenced value imports', () => {
    const result = transform(`
      import { thread, shared as record, atomic as ops } from 'threadly'
      import parse, { unused, type Value } from './helper.js'
      const state = record({ count: 0 })
      const alias = state as typeof state
      export const run = thread(async function count(n: Value): Promise<number> {
        if (n > 1) return count(n - 1)
        ops.add(state, 'count', parse(n))
        return alias.count
      })
    `)

    expect(result.code).toMatch(/"task0_[0-9a-f]{12}", \[state, alias\]/)
    expect(result.workerCode).toContain("import { atomic as ops } from 'threadly'")
    expect(result.workerCode).toContain("import parse from './helper.js'")
    expect(result.workerCode).toMatch(
      /task0_[0-9a-f]{12}: \(state, alias\) => async function count\(n: Value\)/,
    )
    expect(result.workerCode).toContain('return count(n - 1)')
    expect(result.workerCode).not.toContain('unused')
    expect(result.workerCode).not.toContain('record')
  })

  it('extracts named and inline actor classes using their original receiver and captures', () => {
    const { code, workerCode } = transform(`
      import { actor, thread } from 'threadly'
      const step = 2
      class Counter {
        #value: number
        constructor(initial: number) { this.#value = initial }
        #hidden() { return this.#value }
        private hidden() { return this.#hidden() }
        protected protectedMethod() { return this.hidden() }
        static reset() { return 0 }
        get value() { return this.#value }
        add() { return this.#value += step }
        'read'() { return this.protectedMethod() }
      }
      export const counter = actor(Counter, 5)
      export const inline = actor(class { result() { return step } })
      export const task = thread(() => step)
    `)

    expect(code).toMatch(/_bindActor\(_threadlyWorker, "actor0_[0-9a-f]{12}", \[step\], 5\)/)
    expect(code).toMatch(/_bindActor\(_threadlyWorker, "actor1_[0-9a-f]{12}", \[step\]\)/)
    expect(workerCode).toMatch(/actor0_[0-9a-f]{12}: \{\s+create: step => class Counter/)
    expect(workerCode).toMatch(/actor1_[0-9a-f]{12}: \{\s+create: step => class/)
    expect(workerCode).toContain('methods: ["add", "read"]')
    expect(workerCode).toContain('methods: ["result"]')
    expect(workerCode).toContain('return this.#value += step')
    expect(workerCode).toMatch(/task0_[0-9a-f]{12}: step => \(\) => step/)
  })

  it('rewrites a task inside an actor constructor argument before binding the actor', () => {
    const { code, workerCode } = transform(`
      import { actor, thread } from 'threadly'

      class Counter {
        constructor(initial) {
          this.count = initial
        }
      }

      export const counter = actor(Counter, await thread(() => 42)())
    `)

    expect(code).toMatch(
      /_bindActor\(_threadlyWorker, "actor0_[0-9a-f]{12}", \[\], await _bindTask\(/,
    )
    expect(workerCode).toContain('() => 42')
    expect(workerCode).toContain('class Counter')
  })
})

describe('captured values', () => {
  it('passes literal data to the task binding as one capture', () => {
    const result = transform(`
      import { thread } from 'threadly'
      const options = { scale: [-2, 4], adjustment: { amount: 1 } } as const
      type Options = typeof options
      const hostValue = options.scale[1]
      const calculate = thread((value: number) =>
        value * options.scale[0] + options['adjustment'].amount + options.scale.length,
      )
    `)

    expect(result.code).toMatch(/_bindTask\(_threadlyWorker, "task0_[0-9a-f]{12}", \[options\]\)/)
    expect(result.workerCode).toContain("options['adjustment'].amount")
    expect(result.workerCode).not.toContain('const options')
  })

  it('recognizes JSON documents from the lexically bound shared import', () => {
    const result = transform(`
      import { thread, shared as memory } from 'threadly'
      const document = memory.json({ count: 0 })
      export const update = thread(() => {
        document.update((draft) => {
          draft.count++
        })
      })
    `)

    expect(result.code).toMatch(/\[document\]/)
    expect(result.workerCode).toContain('document.update')
  })

  it('rejects JSON documents from unrelated imports and shadowed bindings', () => {
    const lookalike = `
      import { thread } from 'threadly'
      import { shared } from './lookalike.js'

      const document = shared.json({ count: 0 })
      const update = thread(() => document.read())
    `

    const shadowed = `
      import { thread, shared } from 'threadly'

      function make(shared) {
        const document = shared.json({ count: 0 })
        return thread(() => document.read())
      }
    `

    expect(() => transform(lookalike)).toThrow('Cannot capture "document"')
    expect(() => transform(shadowed)).toThrow('Cannot capture "document"')
  })
})

describe('source maps and diagnostics', () => {
  it('maps extracted function lines to the input', () => {
    const source =
      "import { thread } from 'threadly'\nconst run = thread(() => {\n  throw new Error('failed')\n})\n"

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
    ['let value = 2; thread(() => value)', 'Cannot capture "value"'],
    ['const value = () => 2; thread(() => value())', 'Cannot capture "value"'],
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
    const source = `import { thread, actor } from 'threadly'\n${body}`
    expect(() => transform(source)).toThrow(ThreadlyCompileError)
    expect(() => transform(source)).toThrow(reason)
    expect(() => transform(source)).toThrow(/\/src\/example\.ts:2:\d+:/)
  })
})

describe('shared field updates', () => {
  it.each([
    'state.count++',
    '++state.count',
    'state.count += 2',
    '{ const alias = state; alias.count++ }',
    '{ const alias = state; const other = alias; (other as typeof state).count += 1 }',
    '{ const alias = state; function update() { alias.count++ }; update() }',
  ])('rejects non-atomic capture updates: %s', (operation) => {
    const source = `
      import { shared, thread } from 'threadly'

      const state = shared({ count: 0 })
      const update = thread(() => ${operation})
    `

    expect(() => transform(source)).toThrow('not atomic')
  })

  it('preserves local updates and captures fixed records and mutexes', () => {
    const result = transform(`
      import { fixed, mutex, thread } from 'threadly'

      const data = fixed({ x: 'f32' })
      const guard = mutex()

      const run = thread(async () => {
        let x = 0
        const unlock = await guard.lock()

        try {
          data.x = ++x
        } finally {
          unlock()
        }
      })
    `)

    expect(result.code).toContain('[guard, data]')
    expect(result.workerCode).toContain('++x')
  })
})

it('rejects transitive worker imports of the host and ignores erased declarations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'threadly-imports-'))
  const input = join(root, 'host.ts')
  const bridge = join(root, 'bridge.ts')
  const dependency = join(root, 'dependency.ts')
  const source = `
    import { thread } from 'threadly'
    import { multiplier } from './bridge.js'
    export type TypeOnly = number
    export const calculate = thread((x: number) => x * multiplier)
  `
  try {
    await writeFile(input, source)
    await writeFile(bridge, "export * from './dependency.js'")
    await writeFile(dependency, "import './host.js'; export const multiplier = 2")
    expect(() => compile(source, input, worker)).toThrow(
      './bridge.js -> ./dependency.js -> ./host.js',
    )
    await writeFile(dependency, "export { calculate as multiplier } from './host.js'")
    expect(() => compile(source, input, worker)).toThrow('Cannot import the host module')
    await writeFile(
      dependency,
      "import { type TypeOnly } from './host.js'; export const multiplier = 2",
    )
    expect(() => compile(source, input, worker)).toThrow('Cannot import the host module')
    await writeFile(
      dependency,
      `
      import type { TypeOnly } from './host.js'
      export type * from './host.js'
      import './bridge.js'
      throw new Error('Graph inspection must not execute modules')
      export const multiplier: TypeOnly = 2
    `,
    )
    expect(compile(source, input, worker)?.workerCode).toContain("from './bridge.js'")
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
