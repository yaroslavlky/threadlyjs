import { transform, type Compilation, type CompileOptions } from './compile.js'

/**
 * Extract ESM for an adapter that validates the resolved worker graph and output
 * before emission. Relative imports may be redirected by the bundler, so this
 * entry leaves import validation to the adapter. Use compile() for standalone files.
 * @returns Both modules and maps, or null when no eligible calls were found.
 * @throws For unsupported captures or unsafe extraction.
 */
export function compileForBundler(
  source: string,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions = {},
): Compilation | null {
  return transform(source, filename, workerSpecifier, options)
}
