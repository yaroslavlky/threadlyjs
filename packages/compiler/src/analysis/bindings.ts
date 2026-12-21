import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'

export const THREADLY = '@threadlyjs/core'
export const REACT = '@threadlyjs/react'

type ImportBinding = NodePath<
  t.ImportSpecifier | t.ImportDefaultSpecifier | t.ImportNamespaceSpecifier
>
export type WorkerImports = Map<t.ImportDeclaration, Set<ImportBinding['node']>>

export function importBinding(binding: Binding): ImportBinding | undefined {
  const { path } = binding
  if (
    path.isImportSpecifier() ||
    path.isImportDefaultSpecifier() ||
    path.isImportNamespaceSpecifier()
  ) {
    return path
  }
}

export function threadlyImport(
  binding: Binding | undefined,
  source = THREADLY,
): string | undefined {
  const path = binding?.path
  if (!path?.isImportSpecifier() || !path.parentPath.isImportDeclaration()) return
  const declaration = path.parentPath.node
  if (
    declaration.source.value !== source ||
    declaration.importKind === 'type' ||
    path.node.importKind === 'type'
  ) {
    return
  }
  const { imported } = path.node
  return t.isIdentifier(imported) ? imported.name : imported.value
}

export function isExpressionWrapper(path: NodePath) {
  return (
    path.isTSAsExpression() ||
    path.isTSSatisfiesExpression() ||
    path.isTSTypeAssertion() ||
    path.isTSNonNullExpression() ||
    path.isParenthesizedExpression()
  )
}

export function unwrap(path: NodePath): NodePath {
  while (isExpressionWrapper(path)) {
    path = path.get('expression') as NodePath
  }
  return path
}

export function initializedBefore(binding: NodePath, read: NodePath): boolean {
  let declaration = binding.isVariableDeclarator() ? binding.parentPath : binding
  if (declaration?.parentPath?.isExportNamedDeclaration()) declaration = declaration.parentPath
  if (!declaration) return false

  for (let path: NodePath | null = read; path; path = path.parentPath) {
    if (path.isFunctionDeclaration() || path.isClass() || path.isStaticBlock()) return false
    if (
      path.parentPath === binding.parentPath &&
      path.listKey === 'declarations' &&
      typeof binding.key === 'number' &&
      typeof path.key === 'number'
    ) {
      return binding.key < path.key
    }
    if (
      path.parentPath === declaration.parentPath &&
      path.listKey === declaration.listKey &&
      (path.listKey === 'body' || path.listKey === 'consequent') &&
      typeof declaration.key === 'number' &&
      typeof path.key === 'number'
    ) {
      return declaration.key < path.key
    }
  }
  return false
}

export function staticKey(node: t.Node, computed: boolean): string | undefined {
  if (!computed && t.isIdentifier(node)) return node.name
  if (t.isStringLiteral(node) || t.isNumericLiteral(node)) return String(node.value)
}
