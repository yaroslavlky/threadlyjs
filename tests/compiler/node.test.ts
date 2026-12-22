import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const node = promisify(execFile)
const cli = resolve('packages/compiler/dist/cli.mjs')
const loader = import.meta.resolve('@threadlyjs/compiler/register')

test('Node preload executes worker tasks, aliasing and actors and releases all workers', async () => {
  const result = await node(
    process.execPath,
    ['--import', loader, resolve('examples/node/demo.threadly.ts')],
    { cwd: 'examples', timeout: 15000 },
  )
  expect(JSON.parse(result.stdout)).toEqual({ sum: 30, sequence: [55, 89, 144], count: 2, next: 1 })
}, 20000)

test('Node workers update one captured JSON document in parallel', async () => {
  const root = await mkdtemp(resolve('tests/.node-'))
  const file = join(root, 'shared-json.threadly.ts')
  try {
    await writeFile(
      file,
      `
        import { thread, shared, shutdown } from '@threadlyjs/core'

        const document = shared.json({ count: 0 })
        const increment = thread((iterations: number) => {
          for (let i = 0; i < iterations; i++) {
            document.update((draft) => {
              draft.count++
            })
          }
        })

        await Promise.all(Array.from({ length: 3 }, () => increment(500)))
        console.log(JSON.stringify(document.read()))
        await shutdown()
      `,
    )
    const { stdout } = await node(process.execPath, ['--import', loader, file], {
      timeout: 15000,
    })
    expect(JSON.parse(stdout)).toEqual({ count: 1500 })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 20000)

test('Node modes preserve relative imports, mapped frames and ESM paths with spaces', async () => {
  const root = await mkdtemp(resolve('tests/.node-'))
  const file = join(root, 'source #1.threadly.ts')
  try {
    await writeFile(join(root, 'factor.mjs'), 'export const factor = 10')
    await writeFile(
      file,
      `import { thread, shutdown } from '@threadlyjs/core'
import { factor } from './factor.mjs'
import { isMainThread } from 'node:worker_threads'
const calculate = thread((a: number) => {
  if (a === 0) throw new Error('test')
  return { value: a * factor, isMainThread }
})
const stack = await calculate(0).catch((error) => error.stack)
console.log(JSON.stringify({ ...(await calculate(4)), stack }))
await shutdown()
`,
    )
    const { stdout } = await node(process.execPath, [cli, file])
    const host = stdout.trim()
    for (const args of [[host], ['--import', loader, file]]) {
      const result = await node(process.execPath, ['--enable-source-maps', ...args], {
        cwd: 'examples',
        timeout: 10000,
      })
      expect(JSON.parse(result.stdout)).toMatchObject({
        value: 40,
        isMainThread: false,
        stack: expect.stringMatching(/threadly\.ts:5:/),
      })
    }
    await writeFile(host, 'preserve me')
    await expect(node(process.execPath, [cli, file])).rejects.toThrow('Refusing to overwrite')
    expect(await readFile(host, 'utf8')).toBe('preserve me')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)

test('Node workers keep helper captures, recursion and caller scopes separate', async () => {
  const root = await mkdtemp(resolve('tests/.node-'))
  const file = join(root, 'helpers.threadly.ts')
  try {
    await writeFile(
      file,
      `
      import { actor, atomic, shared, shutdown, thread } from '@threadlyjs/core'

      const state = shared({ count: 0 })
      const step = 2
      function even(n: number): number {
        if (n > 0) return odd(n - 1)
        atomic.add(state, 'count', 1)
        return Math.abs(-step)
      }
      const odd = (n: number): number => n > 0 ? even(n - 1) : 0
      const direct = thread(even)
      const counter = await actor(class { read() { return even(4) } })

      try {
        const Math = 10
        const compute = thread((step: number) => ({ Math, value: even(2) + step }))
        const result = await compute(3)
        const values = [await direct(3), await direct(2), await counter.read()]
        console.log(JSON.stringify({ result, values, count: state.count }))
      } finally {
        await counter.dispose()
        await shutdown()
      }
    `,
    )

    const { stdout } = await node(process.execPath, ['--import', loader, file], { timeout: 15000 })
    expect(JSON.parse(stdout)).toEqual({
      result: { Math: 10, value: 5 },
      values: [0, 2, 2],
      count: 3,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 20000)
