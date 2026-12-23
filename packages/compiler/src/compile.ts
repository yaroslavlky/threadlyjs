import babelGenerate from '@babel/generator'
import { REACT, THREADLY } from './analysis/bindings.js'
import { assertWorkerImports } from './analysis/imports.js'
import { extractEntries } from './extraction/extract.js'
import { domPermissions } from './generation/dom.js'
import { transformHostModule } from './generation/host.js'
import { buildWorkerModule } from './generation/worker.js'
import { parseModule } from './module.js'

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

/** Matching host and worker modules generated from one source revision. */
export interface Compilation {
  /** Host code with extracted calls replaced by task and actor bindings. */
  code: string
  /** Maps generated host locations to the input file. */
  map: SourceMap
  /** Worker module that registers the extracted handlers and their imports. */
  workerCode: string
  /** Maps worker stack locations to the same input file. */
  workerMap: SourceMap
}

/** Select how the generated host creates and disposes workers. All flags default to false. */
export interface CompileOptions {
  /** Wrap a default constructor import in a worker factory, as required by Vite. */
  workerConstructor?: boolean
  /** Resolve the specifier relative to import.meta.url for Node. Use without workerConstructor. */
  workerUrl?: boolean
  /** Register the default pool for shutdown when the hot module is disposed. */
  hotReload?: boolean

  /**
   * Bind free window and document references in browser tasks and their helpers.
   * Disabled by default. Set true for read-only access through the DOM proxy.
   * @experimental
   */
  dom?:
    | boolean
    | {
        /** Permit DOM writes and mutating methods for trusted tasks. Defaults to false. */
        allowWrites?: boolean
        /** Enable passive page events, animation frames and observers for the job. Defaults to false. */
        events?: boolean
        /** Allow reading and writing script-visible cookies. Defaults to false. */
        cookies?: boolean
        /** Allow reading and changing page storage. Defaults to false. */
        storage?: boolean
        /** Maximum page objects held per job, including a batch. Defaults to 1,024. */
        maxElements?: number
      }
}

/**
 * Extract tasks, actors and their same-module functions into a separate worker module.
 * Resolve relative imports from the original file when emitting both modules.
 *
 * @param source - JavaScript or TypeScript module text.
 * @param filename - Source path for parsing, diagnostics and source maps.
 * @param workerSpecifier - Import or URL used by the host to locate the worker.
 * @param options - Host integration settings.
 * @returns Both modules and maps, or null when no eligible calls were found.
 * @throws {@link ThreadlyCompileError} for unsupported captures or unsafe extraction.
 *
 * @example
 * ```ts
 * const modules = compile(source, 'main.ts', './worker.mjs', { workerUrl: true })
 * ```
 */
export function compile(
  source: string,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions = {},
): Compilation | null {
  return transform(source, filename, workerSpecifier, options, assertWorkerImports)
}

export function transform(
  source: string,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions,
  validateImports?: typeof assertWorkerImports,
): Compilation | null {
  if (!source.includes(THREADLY) && !source.includes(REACT) && !source.includes('\\')) return null

  const ast = parseModule(source, filename)
  const dom = domPermissions(options.dom)
  const entries = extractEntries(ast, source, filename, Boolean(dom))
  if (!entries) return null

  validateImports?.(filename, entries.imports.keys())
  const worker = buildWorkerModule(ast.program, entries, filename)
  transformHostModule(ast.program, entries, filename, workerSpecifier, { ...options, dom })

  const generatorOptions = { sourceMaps: true, sourceFileName: filename }
  const host = generate(ast, generatorOptions, source)
  const generated = generate(worker, generatorOptions, source)
  if (!host.map || !generated.map) throw new Error('Babel did not generate Threadly source maps.')

  return { code: host.code, map: host.map, workerCode: generated.code, workerMap: generated.map }
}
