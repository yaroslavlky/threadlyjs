import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, resolve } from 'node:path'
import type { RspackPluginInstance } from '@rspack/core'
import type { CompileOptions } from '@threadlyjs/compiler'
import { compileForBundler } from '@threadlyjs/compiler/bundler'
import type { Plugin as EsbuildPlugin } from 'esbuild'
import type { Plugin as RolldownPlugin } from 'rolldown'
import type { Plugin as RollupPlugin } from 'rollup'
import { createUnplugin } from 'unplugin'
import type { UnpluginOptions } from 'unplugin'
import type { Connect, Plugin as VitePlugin } from 'vite'
import type { WebpackPluginInstance } from 'webpack'
import type { ViteOptions } from './adapters/vite.js'
import type { PluginOptions } from './options.js'
import { esbuildWorkerUrl, setupEsbuild, type WorkerEntry } from './workers/esbuild.js'
import { clean, nativeQuery, urlQuery, workerId } from './workers/requests.js'
import { workerGraph } from './workers/graph.js'
import { devWorkerImports, viteHostMatcher } from './workers/vite.js'
import { webpackPlugin } from './workers/webpack.js'

const name = '@threadlyjs/unplugin'
const sourceExtension = /\.[cm]?[jt]sx?$/

type WatchContext = { addWatchFile(id: string): void }
type ChunkContext = WatchContext & {
  emitFile(chunk: { type: 'chunk'; id: string; name: string }): string
}

// Vite can answer a conditional worker request with 304 before applying static headers.
// WebKit checks COEP again on that response when a pool starts another worker.
function enableIsolation({ middlewares }: { middlewares: Connect.Server }) {
  middlewares.use((_request, response, next) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    next()
  })
}

/** Bundler-specific factories for the same worker extraction plugin. */
interface ThreadlyPlugin {
  /** Use Vite module workers in development and production. */
  vite(options?: ViteOptions): VitePlugin
  /** Emit worker modules as separate ESM chunks. */
  rollup(options?: PluginOptions): RollupPlugin
  /** Emit worker modules as separate ESM chunks. */
  rolldown(options?: PluginOptions): RolldownPlugin
  /** Use bundled ESM output with an output directory for worker assets. */
  esbuild(options?: PluginOptions): EsbuildPlugin
  /** Let Webpack 5 resolve worker URLs and emit separate chunks. */
  webpack(options?: PluginOptions): WebpackPluginInstance
  /** Let Rspack 2 resolve worker URLs and emit separate chunks. */
  rspack(options?: PluginOptions): RspackPluginInstance
}

/**
 * Create the adapter for your bundler. Use a single adapter import to load
 * only that bundler's types.
 *
 * @example
 * ```ts
 * import threadly from '@threadlyjs/unplugin'
 * const plugins = [threadly.vite()]
 * ```
 */
const threadly: ThreadlyPlugin = createUnplugin<ViteOptions | undefined, false>((options, meta) => {
  const dom = options?.dom ?? false

  if (meta.framework === 'webpack' || meta.framework === 'rspack') {
    const { compiler } = meta.framework === 'webpack' ? meta.webpack : meta.rspack
    return webpackPlugin(name, compiler.options.target, dom)
  }

  const workers = new Map<string, WorkerEntry>()
  const vite = meta.framework === 'vite'
  const query = vite ? nativeQuery : urlQuery
  let root = ''

  const lookup = (id: string) => {
    const path = clean(id)
    return workers.get(path) ?? (root ? workers.get(resolve(root, `.${path}`)) : undefined)
  }

  function sourceModule(id: string) {
    return (
      isAbsolute(id) &&
      sourceExtension.test(id) &&
      !/[/\\]node_modules[/\\]/.test(id) &&
      !workers.has(id)
    )
  }

  function transform(code: string, id: string, settings: CompileOptions) {
    if (!sourceModule(id)) return

    const result = compileForBundler(code, id, `./${basename(id)}${query}`, settings)
    const worker = workerId(id)
    // An SSR transform must not replace the live browser worker or its DOM settings.
    if (settings.hotReload || !workers.get(worker)?.settings.hotReload) {
      if (result) workers.set(worker, { filename: id, settings, output: result })
      else workers.delete(worker)
    }
    if (!result) return
    return { code: result.code, map: result.map }
  }

  async function loadWorker(this: WatchContext, id: string) {
    const entry = lookup(id)
    if (!entry || id.endsWith(urlQuery) || /[?&]worker(?:&|$)/.test(id)) return
    // Vite dev treats watched files as imports. hotUpdate invalidates this URL instead.
    if (!entry.settings.hotReload) this.addWatchFile(entry.filename)

    // During development, the worker URL may be requested before the updated host module.
    const output =
      entry.output ??
      compileForBundler(await readFile(entry.filename, 'utf8'), entry.filename, '', entry.settings)
    return output
      ? { code: output.workerCode, map: output.workerMap, meta: { threadlyHost: entry.filename } }
      : 'export {}'
  }

  function loadChunk(this: ChunkContext, id: string) {
    if (!id.endsWith(urlQuery)) return loadWorker.call(this, id)
    const entry = lookup(id)
    if (!entry) return

    const file = this.emitFile({
      type: 'chunk',
      id: workerId(entry.filename),
      name: `${basename(entry.filename, extname(entry.filename))}-threadly`,
    })
    const prefix = meta.framework === 'rollup' ? 'ROLLUP' : 'ROLLDOWN'
    return `export default new URL(import.meta.${prefix}_FILE_URL_${file}, import.meta.url);`
  }

  function viteWorkerPlugin(): VitePlugin {
    return {
      name: `${name}:worker`,
      enforce: 'pre',
      resolveId(id) {
        if (workers.has(id)) return id
      },
      load: loadWorker,
      transform(code, id) {
        if (!sourceModule(id)) return
        if (compileForBundler(code, id, '', { dom })) {
          return { code, map: null, meta: { threadlyNested: true } }
        }
      },
      ...workerGraph(viteHostMatcher),
    }
  }

  const plugin: UnpluginOptions = {
    name,
    enforce: 'pre',
    resolveId(id, importer) {
      if (importer && id.startsWith('./') && id.endsWith(query)) {
        const filename = resolve(dirname(importer), clean(id))
        const worker = workerId(filename)
        if (workers.has(worker)) return worker + (vite ? '?worker' : urlQuery)
      }
      if (lookup(id)) {
        if (workers.has(clean(id))) return id
        return resolve(root, `.${id}`)
      }
    },
    transform(code, id) {
      const context = this.getNativeBuildContext?.()
      const node =
        context?.framework === 'esbuild' && context.build.initialOptions.platform === 'node'

      return transform(code, id, { dom: node ? false : dom })
    },
  }

  if (vite) {
    plugin.load = loadWorker
    plugin.vite = {
      ...(options?.crossOriginIsolation === true && {
        configureServer: enableIsolation,
        configurePreviewServer: enableIsolation,
      }),
      applyToEnvironment(this: VitePlugin, environment) {
        if (
          environment.getTopLevelConfig().command !== 'serve' ||
          environment.config.consumer === 'server'
        ) {
          return true
        }
        const { name, resolveId, load, transform, hotUpdate } = this
        return [{ name, resolveId, load, transform, hotUpdate }, devWorkerImports(name, workers)]
      },
      config(config) {
        const userPlugins = config.worker?.plugins
        return {
          worker: {
            format: config.worker?.format ?? 'es',
            plugins: () => [...(userPlugins?.() ?? []), viteWorkerPlugin()],
          },
        }
      },

      configResolved(config) {
        root = config.root
      },

      transform(code, id, options) {
        const server = options.ssr || this.environment.config.consumer === 'server'

        return transform(code, id, {
          workerConstructor: true,
          hotReload: this.environment.mode === 'dev' && !server,
          dom: server ? false : dom,
        })
      },

      hotUpdate({ file, timestamp }) {
        const id = workerId(file)
        const entry = workers.get(id)
        if (!entry) return
        entry.output = undefined

        const graph = this.environment.moduleGraph
        const visited = new Set<Parameters<typeof graph.invalidateModule>[0]>()
        for (const module of graph.getModulesByFile(id) ?? []) {
          graph.invalidateModule(module, visited, timestamp, true)
        }
      },
    }
  } else if (meta.framework === 'rollup' || meta.framework === 'rolldown') {
    plugin.rollup = { load: loadChunk, ...workerGraph() }

    let node = false
    plugin.rolldown = {
      load: loadChunk,
      ...workerGraph(),
      buildStart(options) {
        node = options.platform === 'node'
      },
      transform(code, id) {
        return transform(code, id, { dom: node ? false : dom })
      },
    }
  } else if (meta.framework === 'esbuild') {
    plugin.load = (id) => {
      const entry = lookup(id)
      if (id.endsWith(urlQuery) && entry) return esbuildWorkerUrl(workerId(entry.filename))
    }
    plugin.esbuild = { setup: setupEsbuild(name, lookup) }
  }

  return plugin
})

export default threadly
