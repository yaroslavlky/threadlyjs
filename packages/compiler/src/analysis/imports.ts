import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import * as t from '@babel/types'
import { parseModule, ThreadlyCompileError } from '../module.js'

function staticDependency(statement: t.Statement): string | undefined {
  // Inline type specifiers can leave a side-effect import with verbatimModuleSyntax.
  if (t.isImportDeclaration(statement) && statement.importKind !== 'type') {
    return statement.source.value
  }
  if (
    (t.isExportNamedDeclaration(statement) || t.isExportAllDeclaration(statement)) &&
    statement.exportKind !== 'type'
  ) {
    return statement.source?.value
  }
}

const scriptExtensions = ['.js', '.ts', '.jsx', '.tsx', '.mjs', '.mts', '.cjs', '.cts']
const relativeModule = /^\.\.?\//
const typeScriptExtension: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

function moduleCandidates(path: string, ext: string) {
  const candidates = [path]
  if (ext) {
    for (const extension of typeScriptExtension[ext] ?? []) {
      candidates.push(path.slice(0, -ext.length) + extension)
    }
  } else {
    for (const extension of scriptExtensions) {
      candidates.push(path + extension, resolve(path, 'index' + extension))
    }
  }

  return candidates
}

export function assertWorkerImports(filename: string, imports: Iterable<t.ImportDeclaration>) {
  const roots = [...imports].filter((declaration) => relativeModule.test(declaration.source.value))
  if (!roots.length) return

  const host = resolve(filename)
  const realHost = statSync(host, { throwIfNoEntry: false })?.isFile() ? realpathSync(host) : host
  const visited = new Set<string>()

  function reachesHost(importer: string, specifier: string): string[] | undefined {
    if (!relativeModule.test(specifier)) return
    const path = resolve(dirname(importer), specifier.replace(/[?#].*$/, ''))
    const ext = extname(path)
    if (ext && !scriptExtensions.includes(ext)) return

    for (const candidate of moduleCandidates(path, ext)) {
      if (candidate === host || candidate === realHost) return [specifier]
      if (!statSync(candidate, { throwIfNoEntry: false })?.isFile()) continue
      const file = realpathSync(candidate)
      if (file === realHost) return [specifier]
      if (visited.has(file)) return
      visited.add(file)

      const dependency = parseModule(readFileSync(file, 'utf8'), file)
      for (const statement of dependency.program.body) {
        const source = staticDependency(statement)
        const chain = source && reachesHost(file, source)
        if (chain) return [specifier, ...chain]
      }
      return
    }
  }

  for (const declaration of roots) {
    let chain: string[] | undefined
    try {
      chain = reachesHost(host, declaration.source.value)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new ThreadlyCompileError(
        filename,
        declaration,
        `Cannot inspect worker imports. ${reason}`,
      )
    }
    if (chain) {
      throw new ThreadlyCompileError(
        filename,
        declaration,
        `Cannot import the host module from its extracted worker (${chain.join(' -> ')}).`,
      )
    }
  }
}
