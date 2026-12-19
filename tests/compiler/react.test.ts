import { describe, expect, it } from 'vitest'
import { compile } from '../../packages/compiler/src/index.js'
import { transform, filename, worker } from './fixture.js'

describe('React hook extraction', () => {
  it('keeps the hook and dependency list on the host and extracts the computation', () => {
    const { code, workerCode } = transform(`
      import { useThreadMemo as useCompute } from '@threadlyjs/react'
      import { search } from './search.js'
      function App({ rows, query }) {
        return useCompute(() => search(rows, query), [rows, query])
      }
    `)
    expect(code).toContain('useCompute({')
    expect(code).toContain('captures: [rows, query]')
    expect(code).toContain('}, [rows, query])')
    expect(workerCode).toContain('search(rows, query)')
    expect(workerCode).toContain('@threadlyjs/react/worker')
    expect(workerCode).not.toContain('useThreadMemo')
  })

  it('recognizes imported reducers and ignores unrelated or shadowed hook names', () => {
    const { workerCode } = transform(`
      import { useThreadReducer } from '@threadlyjs/react'
      import reduce from './reduce.js'
      export const useCounter = () => useThreadReducer(reduce, 0)
    `)
    expect(workerCode).toContain('import reduce')
    expect(workerCode).toContain('hookReducer')
    expect(
      compile(
        `
      import { useThread } from '@threadlyjs/react'
      import { useThreadMemo } from './other.js'
      function component(useThread) { useThread(() => 1) }
      useThreadMemo(() => 2, [])
    `,
        filename,
        worker,
      ),
    ).toBeNull()
  })

  it.each([
    ['useThreadMemo(() => query, [])', 'Cannot capture "query"'],
    ['useThread(() => state.count++)', 'not atomic'],
    ['useThread(() => useSharedState({ count: 0 }))', 'React belongs on the host'],
    ['useThread(query)', 'hook callback'],
    ['useThread(() => window.document)', 'Unknown worker binding'],
  ])('rejects unsafe callbacks in %s', (expression, reason) => {
    expect(() =>
      transform(`
      import { useThread, useThreadMemo, useSharedState } from '@threadlyjs/react'
      function App(query) {
        const state = useSharedState({ count: 0 })
        return ${expression}
      }
    `),
    ).toThrow(reason)
  })
})
