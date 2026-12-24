import { describe, expect, it } from 'vitest'
import { transform } from './fixture.js'

describe('captured values', () => {
  it('passes literal data to the task binding as one capture', () => {
    const result = transform(`
      import { thread } from '@threadlyjs/core'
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

  it('captures graph factories and diagnoses compound writes to their descendants', () => {
    const source = `
      import { thread, shared as memory } from '@threadlyjs/core'
      const state = memory({ progress: { count: 0 }, files: [] })
    `
    expect(transform(source + 'const append = thread(() => state.files.push(1))').code).toContain(
      '[state]',
    )
    expect(() =>
      transform(source + 'const increment = thread(() => state.progress.count++)'),
    ).toThrow('not atomic')
  })

  it('recognizes JSON documents from the lexically bound shared import', () => {
    const result = transform(`
      import { thread, shared as memory } from '@threadlyjs/core'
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
      import { thread } from '@threadlyjs/core'
      import { shared } from './lookalike.js'

      const document = shared.json({ count: 0 })
      const update = thread(() => document.read())
    `

    const shadowed = `
      import { thread, shared } from '@threadlyjs/core'

      function make(shared) {
        const document = shared.json({ count: 0 })
        return thread(() => document.read())
      }
    `

    expect(() => transform(lookalike)).toThrow('Cannot capture "document"')
    expect(() => transform(shadowed)).toThrow('Cannot capture "document"')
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
      import { shared, thread } from '@threadlyjs/core'

      const state = shared({ count: 0 })
      const update = thread(() => ${operation})
    `

    expect(() => transform(source)).toThrow('not atomic')
  })

  it('preserves local updates and captures fixed records and mutexes', () => {
    const result = transform(`
      import { fixed, mutex, thread } from '@threadlyjs/core'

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
