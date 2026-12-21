import { basename, isAbsolute } from 'node:path'
import { compile, type CompileOptions } from '@threadlyjs/compiler'
import type { UnpluginOptions } from 'unplugin'
import { clean, urlQuery } from './requests.js'

const webpackWorkerQuery = '?threadly-worker'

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
        const result = compile(code, filename, specifier + urlQuery, { dom: node ? false : dom })
        if (!result) return
        return id === filename
          ? { code: result.code, map: result.map }
          : { code: result.workerCode, map: result.workerMap }
      },
    },
  }
}
