import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rspack } from '@rspack/core'
import threadly from '@threadlyjs/unplugin'
import esbuildPlugin from '@threadlyjs/unplugin/esbuild'
import rolldownPlugin from '@threadlyjs/unplugin/rolldown'
import rollupPlugin from '@threadlyjs/unplugin/rollup'
import rspackPlugin from '@threadlyjs/unplugin/rspack'
import vitePlugin from '@threadlyjs/unplugin/vite'
import webpackPlugin from '@threadlyjs/unplugin/webpack'
import { build } from 'esbuild'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import { createServer } from 'vite'
import { expect, test } from 'vitest'
import webpack from 'webpack'

const source = `import { thread } from '@threadlyjs/core'

export const title = thread(() => document.title)
`
const proxySource = source.replace('document.title', 'document.querySelectorAll("title").length')
const options = { dom: { mode: 'proxy', maxElements: 17 } } as const
const external = ['@threadlyjs/core', '@threadlyjs/browser']

async function project(code = source) {
  const parent = fileURLToPath(new URL('.', import.meta.url))
  const root = await mkdtemp(join(parent, '.threadly-dom-'))
  const entry = join(root, 'app.mjs')
  await writeFile(entry, code)

  return {
    root,
    entry,
    dir: join(root, 'out'),
    remove: () => rm(root, { recursive: true, force: true }),
  }
}

async function nativeBuild(bundler: 'webpack' | 'rspack', entry: string, dir: string) {
  const config = {
    mode: 'none' as const,
    target: 'web' as const,
    entry,
    output: { path: dir },
    externals: Object.fromEntries(external.map((name) => [name, 'commonjs ' + name])),
  }

  await new Promise<void>((resolve, reject) => {
    function done(error?: Error | null, stats?: { hasErrors(): boolean } | null) {
      if (error) return reject(error)
      if (!stats || stats.hasErrors()) return reject(new Error(String(stats)))

      resolve()
    }

    if (bundler === 'webpack') {
      webpack({ ...config, plugins: [webpackPlugin(options)] }, done)
    } else {
      rspack({ ...config, plugins: [rspackPlugin(options)] }, done)
    }
  })
}

test.each(['rollup', 'rolldown', 'esbuild', 'webpack', 'rspack'] as const)(
  '%s emits the page grant and worker lookup in separate browser chunks',
  async (bundler) => {
    const { entry, dir, remove } = await project(proxySource)

    try {
      if (bundler === 'webpack' || bundler === 'rspack') {
        await nativeBuild(bundler, entry, dir)
      } else if (bundler === 'esbuild') {
        await build({
          entryPoints: [entry],
          bundle: true,
          format: 'esm',
          outdir: dir,
          external,
          plugins: [esbuildPlugin(options)],
        })
      } else {
        const input = { input: entry, external }
        const bundle =
          bundler === 'rollup'
            ? await rollup({ ...input, plugins: [rollupPlugin(options)] })
            : await rolldown({ ...input, plugins: [rolldownPlugin(options)] })

        try {
          await bundle.write({ dir, format: 'es' })
        } finally {
          await bundle.close()
        }
      }

      const files = (await readdir(dir)).filter((file) => /\.m?js$/.test(file))
      const code = await Promise.all(files.map((file) => readFile(join(dir, file), 'utf8')))
      const host = code.find((chunk) => chunk.includes('createDomBridge'))
      const worker = code.find((chunk) => chunk.includes('getDom'))

      expect(host).toMatch(/maxElements["']?\s*:\s*17/)
      expect(host).toMatch(/mode["']?\s*:\s*["']proxy["']/)
      expect(worker).toContain('document.querySelectorAll')
      expect(worker).not.toBe(host)
    } finally {
      await remove()
    }
  },
  30000,
)

test('Vite keeps DOM access on a worker-first reload and rejects the same task in SSR', async () => {
  const fixture = await project()
  const server = await createServer({
    root: fixture.root,
    configFile: false,
    logLevel: 'silent',
    plugins: [vitePlugin({ dom: true, crossOriginIsolation: true })],
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: { server: createHttpServer() } },
  })

  try {
    const host = await server.transformRequest('/app.mjs')
    expect(host?.code).toContain('createDomBridge')

    const wrapper = host?.code.match(/"([^"\n]*\?worker)"/)?.[1]
    if (!wrapper) throw new Error('Expected Vite worker constructor import')

    const entry = await server.transformRequest(wrapper)
    const workerUrl = entry?.code.match(/"([^"\n]*\?worker_file&type=module)"/)?.[1]
    if (!workerUrl) throw new Error('Expected Vite worker URL')

    expect((await server.transformRequest(workerUrl))?.code).toContain('getDom')

    await writeFile(fixture.entry, proxySource)

    await expect
      .poll(async () => (await server.transformRequest(workerUrl))?.code, { timeout: 5000 })
      .toContain('document.querySelectorAll')
    expect((await server.transformRequest(workerUrl))?.code).toContain('getDom')
    await expect(server.ssrLoadModule('/app.mjs')).rejects.toThrow(/document/)
  } finally {
    await server.close()
    await fixture.remove()
  }
}, 20000)

test.each(['browser', 'node'] as const)(
  'DOM access stays disabled for %s defaults or Node targets',
  async (platform) => {
    const { entry, dir, remove } = await project()

    try {
      const compilation = build({
        entryPoints: [entry],
        bundle: true,
        format: 'esm',
        platform,
        outdir: dir,
        external,
        logLevel: 'silent',
        plugins: [threadly.esbuild(platform === 'node' ? options : {})],
      })

      await expect(compilation).rejects.toThrow(/document/)
    } finally {
      await remove()
    }
  },
)
