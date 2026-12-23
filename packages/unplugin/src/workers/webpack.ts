import { basename, isAbsolute } from 'node:path'
import type { CompileOptions } from '@threadlyjs/compiler'
import { compileForBundler } from '@threadlyjs/compiler/bundler'
import type { UnpluginOptions } from 'unplugin'
import { clean, urlQuery } from './requests.js'
import { installWorkerChecks, webpackWorkerQuery } from './webpack-graph.js'

export function webpackPlugin(
  name: string,
  target: string | readonly string[] | false | undefined,
  dom: NonNullable<CompileOptions['dom']>,
): UnpluginOptions {
  const targets = typeof target === 'string' ? [target] : target || []
  const node = targets.some((value) => /^(?:async-)?node/.test(value))

  return {
    name,
    enforce: 'pre',
    webpack(compiler) {
      const rejected = new WeakSet()
      compiler.hooks.thisCompilation.tap(name, (compilation) => {
        installWorkerChecks(name, compilation, () => rejected.add(compilation))
      })
      compiler.hooks.shouldEmit.tap({ name, stage: -Infinity }, (compilation) =>
        rejected.has(compilation) ? false : undefined,
      )
    },
    rspack(compiler) {
      const rejected = new WeakSet()
      compiler.hooks.thisCompilation.tap(name, (compilation) => {
        installWorkerChecks(name, compilation, () => rejected.add(compilation))
      })
      compiler.hooks.shouldEmit.tap({ name, stage: -Infinity }, (compilation) =>
        rejected.has(compilation) ? false : undefined,
      )
    },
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
        const result = compileForBundler(code, filename, specifier + urlQuery, {
          dom: node ? false : dom,
        })
        if (!result) {
          if (id === filename) return
          // A separate loader pass can see a newer source revision during watch.
          throw new Error(`Threadly could not extract the worker entry for ${filename}.`)
        }
        return id === filename
          ? { code: result.code, map: result.map }
          : { code: result.workerCode, map: result.workerMap }
      },
    },
  }
}
