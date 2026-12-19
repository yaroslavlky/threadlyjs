import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { compileNodeModules, workerSuffix } from './modules.js'

const entry = /\.threadly\.m?[jt]s$/

registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier.startsWith('file:') &&
      specifier.endsWith(workerSuffix) &&
      entry.test(specifier.slice(0, -workerSuffix.length))
    ) {
      return { shortCircuit: true, url: specifier }
    }
    return next(specifier, context)
  },

  load(url, context, next) {
    const worker = url.endsWith(workerSuffix)
    const source = worker ? url.slice(0, -workerSuffix.length) : url
    if (!source.startsWith('file:') || !entry.test(source) || source.includes('/node_modules/')) {
      return next(url, context)
    }
    const output = compileNodeModules(fileURLToPath(source))
    return { shortCircuit: true, format: 'module', source: worker ? output.worker : output.host }
  },
})
