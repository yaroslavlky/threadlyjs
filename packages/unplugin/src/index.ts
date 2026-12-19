import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, resolve } from 'node:path'
import { compile } from '@threadly/compiler'
import type { RspackPluginInstance } from '@rspack/core'
import type { Compilation } from '@threadly/compiler'
import type { Plugin as EsbuildPlugin } from 'esbuild'
import type { Plugin as RolldownPlugin } from 'rolldown'
import type { Plugin as RollupPlugin } from 'rollup'
import { createUnplugin } from 'unplugin'
import type { UnpluginOptions } from 'unplugin'
import type { Plugin as VitePlugin } from 'vite'
import type { WebpackPluginInstance } from 'webpack'
import { esbuildWorkerUrl, setupEsbuild } from './esbuild-worker.js'

const name = 'unplugin-threadly'
const sourceExtension = /\.[cm]?[jt]sx?$/
const clean = (id: string) => id.replace(/[?#].*$/, '')
const workerId = (filename: string) => `${filename}.threadly-worker${extname(filename)}`
const urlQuery = '?threadly-url'
const nativeQuery = '?threadly&worker'
const webpackWorkerQuery = '?threadly-worker'

type Worker = {
  filename: string
  output?: Pick<Compilation, 'workerCode' | 'workerMap'> | undefined
}

type WatchContext = { addWatchFile(id: string): void }
type ChunkContext = WatchContext & {
  emitFile(chunk: { type: 'chunk'; id: string; name: string }): string
}

interface ThreadlyPlugin {
  vite(): VitePlugin
  rollup(): RollupPlugin
  rolldown(): RolldownPlugin
  esbuild(): EsbuildPlugin
  webpack(): WebpackPluginInstance
  rspack(): RspackPluginInstance
}

const threadly: ThreadlyPlugin = createUnplugin<void, false>((_, meta) => {
  if (meta.framework === 'webpack' || meta.framework === 'rspack') {
    return {
      name,
      enforce: 'pre',
      transform: {
        filter: { id: { include: /\.[cm]?[jt]sx?(?:\?|$)/, exclude: /[/\\]node_modules[/\\]/ } },
        handler(code, id) {
          const filename = clean(id)
          if (!isAbsolute(filename)) return
          const specifier = `./${basename(filename)}`
          if (id === filename + urlQuery) {
            const worker = JSON.stringify(specifier + webpackWorkerQuery)
            return `export default () => new Worker(new URL(${worker}, import.meta.url), { type: 'module' });`
          }
          if (id !== filename && id !== filename + webpackWorkerQuery) return
          const result = compile(code, filename, specifier + urlQuery)
          if (!result) return
          return id === filename
            ? { code: result.code, map: result.map }
            : { code: result.workerCode, map: result.workerMap }
        },
      },
    }
  }

  const workers = new Map<string, Worker>()
  const vite = meta.framework === 'vite'
  let root = ''
  const lookup = (id: string) => {
    const path = clean(id)
    return workers.get(path) ?? (root ? workers.get(resolve(root, `.${path}`)) : undefined)
  }

  function transform(code: string, id: string, hotReload = false) {
    if (
      !isAbsolute(id) ||
      !sourceExtension.test(id) ||
      /[/\\]node_modules[/\\]/.test(id) ||
      workers.has(id)
    )
      return
    const query = vite ? nativeQuery : urlQuery
    const result = compile(code, id, `./${basename(id)}${query}`, {
      workerConstructor: vite,
      hotReload,
    })
    if (!result) return
    workers.set(workerId(id), { filename: id, output: result })
    return { code: result.code, map: result.map }
  }

  async function loadWorker(this: WatchContext, id: string) {
    const entry = lookup(id)
    if (!entry || id.endsWith(urlQuery) || /[?&]worker(?:&|$)/.test(id)) return
    this.addWatchFile(entry.filename)
    // During development, the worker URL may be requested before the updated host module.
    const output =
      entry.output ?? compile(await readFile(entry.filename, 'utf8'), entry.filename, '')
    return output ? { code: output.workerCode, map: output.workerMap } : 'export {}'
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

  const plugin: UnpluginOptions = {
    name,
    enforce: 'pre',
    resolveId(id, importer) {
      const query = vite ? nativeQuery : urlQuery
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
      return transform(code, id)
    },
  }
  if (vite) {
    plugin.load = loadWorker
    plugin.vite = {
      config(config) {
        const userPlugins = config.worker?.plugins
        return {
          worker: {
            format: config.worker?.format ?? 'es',
            plugins: () => [
              ...(userPlugins?.() ?? []),
              {
                name: `${name}:worker`,
                enforce: 'pre',
                resolveId(id) {
                  if (workers.has(id)) return id
                },
                load: loadWorker,
              },
            ],
          },
        }
      },
      configResolved(config) {
        root = config.root
      },
      transform(code, id, options) {
        return transform(code, id, this.environment.mode === 'dev' && !options.ssr)
      },
      hotUpdate({ file, timestamp }) {
        const id = workerId(file)
        const entry = workers.get(id)
        if (!entry) return
        entry.output = undefined
        const graph = this.environment.moduleGraph
        const visited = new Set<Parameters<typeof graph.invalidateModule>[0]>()
        for (const module of graph.getModulesByFile(id) ?? [])
          graph.invalidateModule(module, visited, timestamp, true)
      },
    }
  } else if (meta.framework === 'rollup' || meta.framework === 'rolldown') {
    plugin.rollup = { load: loadChunk }
    plugin.rolldown = { load: loadChunk }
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
