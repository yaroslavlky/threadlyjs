import assert from 'node:assert/strict'
import console from 'node:console'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { compile } from '@threadlyjs/compiler'
import { build, spawnSync, version } from 'bun'

const resolveFromPlugin = createRequire(import.meta.resolve('@threadlyjs/unplugin'))
const { createUnplugin } = await import(resolveFromPlugin.resolve('unplugin'))
const root = await mkdtemp(fileURLToPath(new URL('./.threadly-bun-', import.meta.url)))
try {
  const entry = join(root, 'app.mjs')
  const worker = join(root, 'extracted.mjs')
  const outdir = join(root, 'out')
  const workerRequest = 'threadly-bun-worker'
  await writeFile(join(root, 'helper.mjs'), 'export const multiplier = 10\n')
  await writeFile(
    entry,
    `
    import { thread, shutdown } from '@threadlyjs/core'
    import { isMainThread } from 'node:worker_threads'
    import { multiplier } from './helper.mjs'

    const calculate = thread((value) => ({ value: multiplier * value, isMainThread }))
    try {
      console.log(JSON.stringify(await calculate(3)))
    } finally {
      await shutdown()
    }
  `,
  )
  const hooks = {}
  const plugin = createUnplugin(() => {
    let workerCode
    return {
      name: 'threadly-bun-probe',
      transform(source, filename) {
        if (filename !== entry) return
        const emitted = compile(source, filename, workerRequest)
        assert(emitted)
        workerCode = emitted.workerCode
        return { code: emitted.code, map: emitted.map }
      },
      resolveId(source) {
        if (source === workerRequest) return workerRequest
      },
      load(id) {
        if (id === workerRequest) {
          return 'import asset from "threadly-bun-asset"; export default new URL(asset, import.meta.url)'
        }
      },
      bun: {
        setup(builder) {
          for (const name of [
            'onResolve',
            'onLoad',
            'onStart',
            'onEnd',
            'emitFile',
            'addWatchFile',
          ]) {
            hooks[name] = typeof builder[name] === 'function'
          }
          builder.onResolve({ filter: /^threadly-bun-asset$/ }, () => ({
            path: 'worker.mjs',
            namespace: 'threadly-assets',
          }))
          builder.onLoad({ filter: /^worker\.mjs$/, namespace: 'threadly-assets' }, async () => {
            assert(workerCode)
            await writeFile(worker, workerCode)
            const result = spawnSync([
              process.execPath,
              'build',
              worker,
              '--target=node',
              '--format=esm',
              '--external',
              '@threadlyjs/core',
            ])
            assert.equal(result.exitCode, 0, result.stderr.toString())
            return { contents: result.stdout, loader: 'file' }
          })
        },
      },
    }
  }).bun()
  const result = await build({
    entrypoints: [entry],
    target: 'node',
    external: ['@threadlyjs/core'],
    outdir,
    naming: { entry: '[name].mjs', asset: '[name]-[hash].[ext]' },
    plugins: [plugin],
  })
  assert(result.success)
  assert(result.outputs.some((file) => file.kind === 'asset' && file.path.endsWith('.mjs')))
  const execution = spawnSync(['node', join(outdir, 'app.mjs')])
  assert.equal(execution.exitCode, 0, execution.stderr.toString())
  const observed = JSON.parse(execution.stdout.toString())
  assert.deepEqual(observed, { value: 30, isMainThread: false })
  console.log(JSON.stringify({ bun: version, hooks, result: observed }, null, 2))
} finally {
  await rm(root, { recursive: true, force: true })
}
