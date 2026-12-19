import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { compile } from '../../packages/compiler/src/index.js'
import { filename, transform, worker } from './fixture.js'

describe('entry extraction', () => {
  it('resolves named aliases and lexical scopes while keeping explicit entries intact', () => {
    const source = `
      import { thread as run } from '@threadlyjs/core'
      import type { thread } from '@threadlyjs/core'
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
    expect(
      compile("import { thread } from 'threadly'; thread(() => 1)", filename, worker),
    ).toBeNull()
    expect(compile('const thread = (n: number) => n; thread(1)', filename, worker)).toBeNull()
    expect(
      compile("import { thread } from './threadly'; thread(() => 1)", filename, worker),
    ).toBeNull()
    expect(
      compile(
        "import type { thread } from '@threadlyjs/core'; type T = typeof thread",
        filename,
        worker,
      ),
    ).toBeNull()
    expect(
      compile("import { thread } from '@threadlyjs/core'; thread({ id: 'x' })", filename, worker),
    ).toBeNull()
    expect(
      compile("import { actor } from '@threadlyjs/core'; actor({ id: 'x' })", filename, worker),
    ).toBeNull()
  })

  it('preserves recursion, async bodies and referenced value imports', () => {
    const result = transform(`
      import { thread, shared as record, atomic as ops } from '@threadlyjs/core'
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
    expect(result.workerCode).toContain("import { atomic as ops } from '@threadlyjs/core'")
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
      import { actor, thread } from '@threadlyjs/core'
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
      import { actor, thread } from '@threadlyjs/core'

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
