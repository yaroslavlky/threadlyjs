import babelGenerate from '@babel/generator'
import { THREADLY } from './bindings.js'
import { extractEntries } from './extract.js'
import { transformHostModule } from './host.js'
import { assertWorkerImports } from './imports.js'
import { parseModule } from './module.js'
import { buildWorkerModule } from './worker.js'

export { ThreadlyCompileError } from './module.js'

// Babel 7's CommonJS exports appear either directly or under default depending on the loader.
const generate =
  (babelGenerate as typeof babelGenerate & { default?: typeof babelGenerate }).default ??
  babelGenerate

interface SourceMap {
  version: number
  file?: string | undefined
  sources: string[]
  names: string[]
  mappings: string
  sourceRoot?: string | undefined
  sourcesContent?: string[] | undefined
}

export interface Compilation {
  code: string
  map: SourceMap
  workerCode: string
  workerMap: SourceMap
}

export interface CompileOptions {
  workerConstructor?: boolean
  workerUrl?: boolean
  hotReload?: boolean
}

/** Extract inline tasks and actors, or return null when no calls need rewriting. */
export function compile(
  source: string,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions = {},
): Compilation | null {
  if (!source.includes(THREADLY) && !source.includes('\\')) return null

  const ast = parseModule(source, filename)
  const entries = extractEntries(ast, source, filename)
  if (!entries) return null

  assertWorkerImports(filename, entries.imports.keys())
  const worker = buildWorkerModule(ast.program, entries, filename)
  transformHostModule(ast.program, entries, filename, workerSpecifier, options)

  const generatorOptions = { sourceMaps: true, sourceFileName: filename }
  const host = generate(ast, generatorOptions, source)
  const generated = generate(worker, generatorOptions, source)
  if (!host.map || !generated.map) throw new Error('Babel did not generate Threadly source maps.')

  return { code: host.code, map: host.map, workerCode: generated.code, workerMap: generated.map }
}
