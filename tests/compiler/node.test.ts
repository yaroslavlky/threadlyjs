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

test('Node workers preserve helper alias identity, captures, recursion and caller scopes', async () => {
  const root = await mkdtemp(resolve('tests/.node-'))
  const file = join(root, 'helpers.threadly.ts')
  try {
    await writeFile(
      file,
      `
      import { actor, atomic, shared, shutdown, thread } from '@threadlyjs/core'
      import { isMainThread } from 'node:worker_threads'

      const state = shared({ count: 0 })
      const step = 2
      function even(n: number): number {
        if (n > 0) return oddAlias(n - 1)
        atomic.add(state, 'count', 1)
        return isMainThread ? -1 : Math.abs(-step)
      }
      const odd = (n: number): number => n > 0 ? even(n - 1) : 0
      const oddAlias = odd
      function bind() { return thread(checkWorkerAlias) }
      function checkWorker() { return !isMainThread }
      let blockedByTDZ = false
      try {
        bind()
      } catch (error) {
        if (!(error instanceof ReferenceError)) throw error
        blockedByTDZ = true
      }
      const checkWorkerAlias = checkWorker
      const evenAlias = even, directAlias = evenAlias
      const direct = thread(directAlias)
      const counter = await actor(class { read() { return evenAlias(4) } })

      try {
        const Math = 10
        const compute = thread((step: number) => ({
          sameFunction: evenAlias === even,
          Math,
          value: evenAlias(2) + step,
        }))
        const result = await compute(3)
        const values = [await direct(3), await direct(2), await counter.read()]
        const ranOnWorker = await bind()()
        console.log(JSON.stringify({ result, values, count: state.count, blockedByTDZ, ranOnWorker }))
      } finally {
        await counter.dispose()
        await shutdown()
      }
    `,
    )

    const { stdout } = await node(process.execPath, ['--import', loader, file], { timeout: 15000 })
    expect(JSON.parse(stdout)).toEqual({
      result: { sameFunction: true, Math: 10, value: 5 },
      values: [0, 2, 2],
      count: 3,
      blockedByTDZ: true,
      ranOnWorker: true,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 20000)

test('a compiled graph capture returns an aliased child to its owner', async () => {
  const { stdout } = await node(process.execPath, [
    '--import',
    loader,
    resolve('examples/node/graph.threadly.ts'),
  ])
  expect(stdout.trim()).toBe(
    'true {"count":1,"name":"Threadly","progress":0.75,"items":[1,2,3,4],"metadata":{"status":"completed"}}',
  )
})

test('Node compiler modes diagnose mutable helper captures and run the argument rewrite', async () => {
  const root = await mkdtemp(resolve('tests/.node-'))
  const file = join(root, 'limits.threadly.ts')
  try {
    await writeFile(
      file,
      `import { thread } from '@threadlyjs/core'
let limit = 10
function below(value: number) {
  return value < limit
}
const allow = thread(below)
limit = 5
await allow(7)
`,
    )
    for (const args of [
      [cli, file],
      ['--import', loader, file],
    ]) {
      await expect(node(process.execPath, args, { timeout: 10000 })).rejects.toMatchObject({
        stderr: expect.stringMatching(
          /limits\.threadly\.ts:4:18: Cannot capture "limit".*explicit argument.*thread -> below -> limit/,
        ),
      })
    }

    await writeFile(
      file,
      `import { shutdown, thread } from '@threadlyjs/core'
let limit = 10
function below(value: number, threshold: number) {
  return value < threshold
}
const allow = thread(below)
try {
  const first = await allow(7, limit)
  limit = 5
  console.log(JSON.stringify([first, await allow(7, limit)]))
} finally {
  await shutdown()
}
`,
    )
    const { stdout: host } = await node(process.execPath, [cli, file], { timeout: 10000 })
    for (const args of [[host.trim()], ['--import', loader, file]]) {
      const { stdout } = await node(process.execPath, args, { timeout: 10000 })
      expect(JSON.parse(stdout)).toEqual([true, false])
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
