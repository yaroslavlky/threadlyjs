import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rspack } from '@rspack/core'
import { chromium } from 'playwright'
import threadlyRspack from '@threadlyjs/unplugin/rspack'
import threadlyWebpack from '@threadlyjs/unplugin/webpack'
import { expect, it } from 'vitest'
import webpack from 'webpack'

const source = `
import { thread, shutdown } from '@threadlyjs/core'
import { multiplier } from './helper.mjs'
globalThis.calculate = thread(value => value * multiplier)
globalThis.shutdown = shutdown
`

it.each(['webpack', 'rspack'] as const)(
  '%s serves a worker from workerPublicPath and rebuilds it after source and dependency edits',
  async (bundler) => {
    const root = await mkdtemp(fileURLToPath(new URL('./.threadly-', import.meta.url)))
    const entry = join(root, 'app.mjs')
    const helper = join(root, 'helper.mjs')
    const output = join(root, 'out')
    await writeFile(entry, source)
    await writeFile(helper, 'export const multiplier = 10\n')
    const config = {
      context: root,
      entry,
      target: 'web' as const,
      mode: 'production' as const,
      devtool: 'source-map' as const,
      output: {
        path: output,
        filename: 'app.js',
        chunkFilename: '[name]-[contenthash].js',
        publicPath: '/scripts/',
        workerPublicPath: '/workers/',
      },
    }
    const compiler =
      bundler === 'webpack'
        ? webpack({ ...config, plugins: [threadlyWebpack()] })
        : rspack({ ...config, plugins: [threadlyRspack()] })
    let complete: ((error?: Error) => void) | undefined
    const nextBuild = () =>
      new Promise<void>((resolve, reject) => {
        complete = (error) => (error ? reject(error) : resolve())
      })
    const first = nextBuild()
    const onBuild = (
      error?: Error | null,
      stats?: { hasErrors(): boolean; toString(options: { all: false; errors: true }): string },
    ) => {
      const finish = complete
      complete = undefined
      if (error) {
        finish?.(error)
      } else if (!stats || stats.hasErrors()) {
        finish?.(
          new Error(
            stats?.toString({ all: false, errors: true }) ?? 'Missing compilation statistics',
          ),
        )
      } else {
        finish?.()
      }
    }
    const watcher = compiler.watch({ aggregateTimeout: 25 }, onBuild)
    try {
      await first
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const page = await browser.newPage()
        const workerPaths = new Set<string>()
        await page.route('http://localhost/**', (route) => {
          const path = new URL(route.request().url()).pathname
          if (path === '/') {
            return route.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><script src="/scripts/app.js"></script>',
            })
          }
          if (path === '/scripts/app.js') {
            return route.fulfill({ contentType: 'text/javascript', path: join(output, 'app.js') })
          }
          const worker = /^\/workers\/([\w-]+\.js)$/.exec(path)?.[1]
          if (worker) {
            workerPaths.add(path)
            return route.fulfill({ contentType: 'text/javascript', path: join(output, worker) })
          }
          return route.fulfill({ status: 404 })
        })
        async function run(expected: number) {
          await page.goto('http://localhost/')
          const value = await page.evaluate(async () => {
            const host = globalThis as typeof globalThis & {
              calculate(value: number): Promise<number>
              shutdown(): Promise<void>
            }
            try {
              return await host.calculate(3)
            } finally {
              await host.shutdown()
            }
          })
          expect(value).toBe(expected)
        }
        await run(30)
        const assetName = [...workerPaths][0]?.slice('/workers/'.length)
        expect(assetName).toBeDefined()
        expect(await readdir(output)).toContain(`${assetName}.map`)
        const sourceMap = JSON.parse(await readFile(join(output, `${assetName}.map`), 'utf8'))
        expect(sourceMap.sourcesContent).toContain(source)

        const sourceUpdate = nextBuild()
        await writeFile(entry, source.replace('value * multiplier', 'value * multiplier + 1'))
        await sourceUpdate
        await run(31)
        expect(workerPaths.size).toBe(2)

        const dependencyUpdate = nextBuild()
        await writeFile(helper, 'export const multiplier = 12\n')
        await dependencyUpdate
        await run(37)
        expect(workerPaths.size).toBe(3)
      } finally {
        await browser.close()
      }
    } finally {
      await new Promise<void>((resolve) => watcher.close(() => resolve()))
      await new Promise<void>((resolve) => compiler.close(() => resolve()))
      await rm(root, { recursive: true, force: true })
    }
  },
  20_000,
)
