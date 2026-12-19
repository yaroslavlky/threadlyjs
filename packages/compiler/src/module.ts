import { parse } from '@babel/parser'
import * as t from '@babel/types'
import { THREADLY } from './analysis/bindings.js'

/** Reports an extraction error at the original call or binding in the input file. */
export class ThreadlyCompileError extends SyntaxError {
  /** One-based line and zero-based column in the source module. */
  readonly loc: { line: number; column: number }

  /** Use the start of the offending node, falling back to the start of the file. */
  constructor(
    /** Path used in diagnostics and source maps. */
    readonly filename: string,
    node: { loc?: { start: { line: number; column: number } } | null | undefined },
    reason: string,
  ) {
    const { line, column } = node.loc?.start ?? { line: 1, column: 0 }
    super(`${filename}:${line}:${column + 1}: ${reason}`)
    this.name = 'ThreadlyCompileError'
    this.loc = { line, column }
  }
}

export function parseModule(source: string, filename: string) {
  return parse(source, {
    sourceType: 'module',
    sourceFilename: filename,
    createImportExpressions: true,
    plugins: [
      ...(/\.[cm]?tsx?$/.test(filename) ? ['typescript' as const] : []),
      ...(/\.[jt]sx$/.test(filename) ? ['jsx' as const] : []),
    ],
  })
}

export function namedImport(
  names: readonly [exported: string, local: t.Identifier][],
  source = THREADLY,
): t.ImportDeclaration {
  return t.importDeclaration(
    names.map(([exported, local]) => t.importSpecifier(local, t.identifier(exported))),
    t.stringLiteral(source),
  )
}
