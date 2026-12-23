import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rspack } from '@rspack/core'
import { chromium } from 'playwright'
import threadlyRspack from '@threadlyjs/unplugin/rspack'
import threadlyWebpack from '@threadlyjs/unplugin/webpack'
import { describe, expect, it } from 'vitest'
import webpack from 'webpack'

const source = `
import { thread, shutdown } from '@threadlyjs/core'
import { calculate } from './lib/helper.mjs'

globalThis.hostStarts = (globalThis.hostStarts ?? 0) + 1
export const step = 2
globalThis.runTask = thread(value => calculate(value))
globalThis.shutdown = shutdown
`

const pureHelper = 'export const calculate = value => [value + 2, globalThis.hostStarts]\n'
const backEdge = "import { step } from '@app'\nexport const calculate = value => value + step\n"
const graphPath = /Threadly worker import path:.*app\.mjs\?threadly-worker.*helper\.mjs.*app\.mjs/s

type Compiler = import('webpack').Compiler | import('@rspack/core').Compiler
type BuildStats = { hasErrors(): boolean; toString(options: { all: false; errors: true }): string }
type Fixture = {
  helper: string
  entrySource?: string
  alias?: 'back-edge' | 'redirect' | undefined
  mixed?: boolean
}

async function fixture(
  bundler: 'webpack' | 'rspack',
  { helper, alias, mixed, entrySource = source }: Fixture,
  verify: (compiler: Compiler, output: string, helperFile: string) => Promise<void>,
) {
  const root = await mkdtemp(fileURLToPath(new URL('./.threadly-', import.meta.url)))
  const entry = join(root, 'app.mjs')
  const output = join(root, 'out')
  const helperFile = join(root, 'lib/helper.mjs')
  try {
    await mkdir(join(root, 'lib'))
    await writeFile(entry, entrySource)
    await writeFile(helperFile, helper)
    await writeFile(join(root, 'pure.mjs'), 'export const step = 2\n')
    const aliases: Record<string, string> = {}
    if (alias === 'back-edge') aliases['@app$'] = entry
    if (alias === 'redirect') aliases['../app.mjs$'] = join(root, 'pure.mjs')

    const config = {
      context: root,
      entry: { app: entry },
      target: 'web' as const,
      mode: 'production' as const,
      output: { path: output, filename: '[name].js', chunkFilename: '[name].js' },
      resolve: { alias: aliases },
      optimization: {
        emitOnErrors: true,
        splitChunks: mixed
          ? {
              chunks: 'all' as const,
              cacheGroups: {
                mixed: {
                  name: 'app-and-helper',
                  test: /[/\\](app|helper)\.mjs$/,
                  enforce: true,
                },
              },
            }
          : (false as const),
      },
    }
    const compiler =
      bundler === 'webpack'
        ? webpack({ ...config, plugins: [threadlyWebpack()] })
        : rspack({ ...config, plugins: [threadlyRspack()] })
    try {
      await verify(compiler, output, helperFile)
    } finally {
      await new Promise<void>((resolve) => compiler.close(() => resolve()))
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function buildErrors(error?: Error | null, stats?: BuildStats) {
  if (error) return error.message
  if (!stats) throw new Error('Missing compilation statistics')
  return stats.hasErrors() ? stats.toString({ all: false, errors: true }) : ''
}

function run(compiler: Compiler) {
  return new Promise<string>((resolve, reject) => {
    compiler.run((error, stats) => {
      try {
        resolve(buildErrors(error, stats))
      } catch (failure) {
        reject(failure)
      }
    })
  })
}

async function assertNoAssets(output: string) {
  await expect(
    readdir(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return []
    }),
  ).resolves.toEqual([])
}

describe.each(['webpack', 'rspack'] as const)('%s worker isolation', (bundler) => {
  it.each([undefined, 'redirect'] as const)(
    'runs in a real worker without host initialization (%s)',
    async (alias) => {
      await fixture(
        bundler,
        {
          alias,
          helper: alias
            ? "import { step } from '../app.mjs'\nexport const calculate = value => [value + step, globalThis.hostStarts]\n"
            : pureHelper,
        },
        async (compiler, output) => {
          expect(await run(compiler)).toBe('')
          const browser = await chromium.launch({ channel: 'chrome' })
          try {
            const page = await browser.newPage()
            await page.route('http://localhost/**', (route) => {
              const path = new URL(route.request().url()).pathname
              if (path === '/') {
                return route.fulfill({
                  contentType: 'text/html',
                  body: '<!doctype html><script src="/app.js"></script>',
                })
              }
              return route.fulfill({ contentType: 'text/javascript', path: join(output, path) })
            })
            await page.goto('http://localhost/')
            expect(
              await page.evaluate(async () => {
                const host = globalThis as typeof globalThis & {
                  runTask(value: number): Promise<[number, number | undefined]>
                  hostStarts: number
                  shutdown(): Promise<void>
                }
                try {
                  return [await host.runTask(5), host.hostStarts]
                } finally {
                  await host.shutdown()
                }
              }),
            ).toEqual([[7, undefined], 1])
          } finally {
            await browser.close()
          }
        },
      )
    },
    20_000,
  )

  it.each([
    ['static alias', backEdge],
    ['query and fragment', backEdge.replace('@app', '@app?variant#fragment')],
    [
      'dynamic alias',
      "export const calculate = async value => value + (await import('@app')).step\n",
    ],
  ])('rejects a resolved host import via %s before emitting assets', async (_label, helper) => {
    await fixture(bundler, { alias: 'back-edge', helper }, async (compiler, output) => {
      expect(await run(compiler)).toMatch(graphPath)
      await assertNoAssets(output)
    })
  })

  it('rejects a nested worker before emitting assets', async () => {
    await fixture(
      bundler,
      {
        helper: `import { thread } from '@threadlyjs/core'
export const calculate = thread(value => value + 2)
`,
      },
      async (compiler, output) => {
        expect(await run(compiler)).toMatch(
          /Threadly worker import path:.*helper\.mjs.*Nested workers/s,
        )
        await assertNoAssets(output)
      },
    )
  })

  it('does not use untransformed source for a generated worker request', async () => {
    await fixture(
      bundler,
      {
        helper: pureHelper,
        entrySource: `import create from './pure.mjs?threadly-url'
globalThis.worker = create()
`,
      },
      async (compiler) => {
        expect(await run(compiler)).toMatch(
          /Threadly could not extract the worker entry.*pure\.mjs/s,
        )
      },
    )
  })

  it('rejects a host grouped with a worker-safe helper before emitting assets', async () => {
    await fixture(bundler, { helper: pureHelper, mixed: true }, async (compiler, output) => {
      expect(await run(compiler)).toMatch(
        /Threadly worker chunk path:.*app-and-helper.*contains.*app\.mjs/s,
      )
      await assertNoAssets(output)
    })
  })

  it('rejects an unsafe watch rebuild without overwriting assets and recovers after a fix', async () => {
    await fixture(
      bundler,
      { alias: 'back-edge', helper: pureHelper },
      async (compiler, output, helperFile) => {
        let nextBuild = Promise.withResolvers<string>()
        const watcher = compiler.watch({ aggregateTimeout: 25 }, (error, stats) => {
          try {
            nextBuild.resolve(buildErrors(error, stats))
          } catch (failure) {
            nextBuild.reject(failure)
          }
        })
        try {
          expect(await nextBuild.promise).toBe('')
          const entry = join(output, 'app.js')
          const initial = await readFile(entry, 'utf8')

          nextBuild = Promise.withResolvers<string>()
          await writeFile(helperFile, backEdge)
          expect(await nextBuild.promise).toMatch(graphPath)
          expect(await readFile(entry, 'utf8')).toBe(initial)

          nextBuild = Promise.withResolvers<string>()
          await writeFile(helperFile, pureHelper.replace('+ 2', '+ 3'))
          expect(await nextBuild.promise).toBe('')
        } finally {
          await new Promise<void>((resolve) => watcher.close(() => resolve()))
        }
      },
    )
  }, 20_000)
})
