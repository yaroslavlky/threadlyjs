import { parse } from '@babel/parser'
import * as t from '@babel/types'
import { THREADLY } from './bindings.js'

export class ThreadlyCompileError extends SyntaxError {
  readonly loc: { line: number; column: number }

  constructor(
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
): t.ImportDeclaration {
  return t.importDeclaration(
    names.map(([exported, local]) => t.importSpecifier(local, t.identifier(exported))),
    t.stringLiteral(THREADLY),
  )
}
