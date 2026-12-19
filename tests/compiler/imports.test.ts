import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { compile } from '../../packages/compiler/src/index.js'
import { worker } from './fixture.js'

it('rejects transitive worker imports of the host and ignores erased declarations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'threadly-imports-'))
  const input = join(root, 'host.ts')
  const bridge = join(root, 'bridge.ts')
  const dependency = join(root, 'dependency.ts')
  const source = `
    import { thread } from '@threadlyjs/core'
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
