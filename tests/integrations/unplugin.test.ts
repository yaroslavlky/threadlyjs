import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as buildEsbuild } from 'esbuild'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import threadly from '@threadlyjs/unplugin'
import { build, createServer } from 'vite'
import { describe, expect, it } from 'vitest'

const temporaryParent = fileURLToPath(new URL('.', import.meta.url))
const taskId = /task0_[0-9a-f]{12}/

async function project(extension: 'ts' | 'mjs', source: string) {
  const root = await mkdtemp(join(temporaryParent, '.threadly-'))
  const entry = join(root, `app.${extension}`)
  await writeFile(entry, source)
  await writeFile(join(root, `helper.${extension}`), 'export const multiplier = 10\n')
  return { root, entry, remove: () => rm(root, { recursive: true, force: true }) }
}

const viteSource = `
import { thread } from '@threadlyjs/core'
import { multiplier } from './helper.ts'
export const calculate = thread((value: number) => value * multiplier)
`

const nodeSource = `
import { thread, shutdown } from '@threadlyjs/core'
import { isMainThread } from 'node:worker_threads'
import { multiplier } from './helper.mjs'
export const calculate = thread(value => ({ value: multiplier * value, isMainThread }))
export { shutdown }
`

interface App {
  calculate(value: number): Promise<{ value: number; isMainThread: boolean }>
  shutdown(): Promise<void>
}

describe('@threadlyjs/unplugin', () => {
  it('maps a thrown esbuild worker error to its original TypeScript line', async () => {
    const fixture = await project(
      'ts',
      `import { thread, shutdown } from '@threadlyjs/core'
const check = thread((value: number) => {
  if (value < 0) throw new RangeError('negative')
  return value
})
try {
  await check.run([-1])
} catch (error) {
  console.log(error.stack)
} finally {
  await shutdown()
}
`,
    )
    try {
      await buildEsbuild({
        entryPoints: [fixture.entry],
        external: ['@threadlyjs/core'],
        plugins: [threadly.esbuild()],
        bundle: true,
        platform: 'node',
        format: 'esm',
        sourcemap: true,
        outdir: join(fixture.root, 'out'),
        outExtension: { '.js': '.mjs' },
      })
      const stack = execFileSync(process.execPath, ['--enable-source-maps', 'out/app.mjs'], {
        cwd: fixture.root,
        encoding: 'utf8',
        timeout: 10000,
      })
      expect(stack).toMatch(/RangeError: negative\s+at worker app\.ts:3:\d+/)
      expect(stack).not.toContain(fixture.root)
    } finally {
      await fixture.remove()
    }
  })

  it('builds a Vite worker asset and maps both output files back to TypeScript', async () => {
    const fixture = await project('ts', viteSource)
    try {
      const result = await build({
        root: fixture.root,
        configFile: false,
        logLevel: 'silent',
        base: '/threadly/',
        plugins: [threadly.vite()],
        build: {
          write: false,
          sourcemap: true,
          rolldownOptions: { input: fixture.entry, preserveEntrySignatures: 'strict' },
        },
      })
      if (!('output' in result)) throw new Error('Expected one Vite bundle')
      const host = result.output.find((file) => file.type === 'chunk' && file.isEntry)
      const worker = result.output.find(
        (file) => file.type === 'asset' && /threadly-worker.*\.js$/.test(file.fileName),
      )
      if (host?.type !== 'chunk' || worker?.type !== 'asset') {
        throw new Error('Expected host and worker outputs')
      }
      const workerCode = worker.source.toString()
      expect(host.code).toContain(`/threadly/${worker.fileName}`)
      expect(host.code).toContain('new Worker(')
      expect(workerCode).toContain(host.code.match(taskId)?.[0])
      expect(workerCode).toMatch(/\*\s*10/)
      expect(host.map?.sourcesContent).toContain(viteSource)
      const workerMap = result.output.find((file) => file.fileName === `${worker.fileName}.map`)
      expect(
        workerMap?.type === 'asset' && JSON.parse(workerMap.source.toString()).sourcesContent,
      ).toContain(viteSource)
    } finally {
      await fixture.remove()
    }
  })

  it('serves distinct Vite host and worker modules and imports the host safely in SSR', async () => {
    const fixture = await project('ts', viteSource)
    const server = await createServer({
      root: fixture.root,
      configFile: false,
      logLevel: 'silent',
      plugins: [threadly.vite()],
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: { server: createHttpServer() } },
    })
    try {
      const host = await server.transformRequest('/app.ts')
      const wrapper = host?.code.match(/"([^"\n]*\?worker)"/)?.[1]
      if (!wrapper) throw new Error('Expected Vite worker constructor import')
      const entry = await server.transformRequest(wrapper)
      const workerUrl = entry?.code.match(/"([^"\n]*\?worker_file&type=module)"/)?.[1]
      if (!workerUrl) throw new Error('Expected Vite module worker URL')
      const worker = await server.transformRequest(workerUrl)
      expect(host?.code).toContain('() => new _threadlyWorkerConstructor()')
      expect(host?.code).toContain('import.meta.hot.dispose(_shutdown)')
      expect(worker?.code).toContain(host.code.match(taskId)?.[0])
      expect(worker?.code).toContain('from "/helper.ts"')
      expect(worker?.code).not.toContain('export const calculate')
      const module: { calculate?: unknown } = await server.ssrLoadModule('/app.ts')
      expect(typeof module.calculate).toBe('function')

      await writeFile(
        fixture.entry,
        viteSource.replace('value * multiplier', 'value * multiplier + 1'),
      )
      await expect
        .poll(async () => (await server.transformRequest(workerUrl))?.code)
        .toContain('value * multiplier + 1')
      const currentHost = await server.transformRequest('/app.ts')
      const newTaskId = currentHost?.code.match(taskId)?.[0]
      expect(newTaskId).toBeDefined()
      expect(newTaskId).not.toBe(host.code.match(taskId)?.[0])
      expect((await server.transformRequest(workerUrl))?.code).toContain(newTaskId)
    } finally {
      await server.close()
      await fixture.remove()
    }
  })

  it.each(['rollup', 'rolldown', 'esbuild'] as const)(
    'executes a %s worker chunk in Node',
    async (bundler) => {
      const fixture = await project('mjs', nodeSource)
      try {
        const options = {
          input: fixture.entry,
          external: ['@threadlyjs/core', 'node:worker_threads'],
        }
        const dir = join(fixture.root, 'out')
        if (bundler === 'esbuild') {
          await buildEsbuild({
            entryPoints: [options.input],
            external: options.external,
            plugins: [threadly.esbuild()],
            bundle: true,
            platform: 'node',
            format: 'esm',
            sourcemap: true,
            outdir: dir,
            outExtension: { '.js': '.mjs' },
          })
        } else {
          const bundle =
            bundler === 'rollup'
              ? await rollup({ ...options, plugins: [threadly.rollup()] })
              : await rolldown({ ...options, plugins: [threadly.rolldown()] })
          try {
            await bundle.write({ dir, format: 'es', entryFileNames: '[name].mjs', sourcemap: true })
          } finally {
            await bundle.close()
          }
        }
        const module = (await import(pathToFileURL(join(dir, 'app.mjs')).href)) as App
        try {
          expect(await module.calculate(3)).toEqual({ value: 30, isMainThread: false })
        } finally {
          await module.shutdown()
        }
      } finally {
        await fixture.remove()
      }
    },
  )
})
