import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { REACT, initializedBefore, staticKey, threadlyImport, unwrap } from './bindings.js'

type CaptureKind = 'primitive' | 'shared' | 'react state' | 'plain data'
type DataShape = 'primitive' | Map<string, DataShape>

export function captureKind(binding: Binding, read: NodePath): CaptureKind | undefined {
  if (
    !binding.constant ||
    binding.kind !== 'const' ||
    !binding.path.isVariableDeclarator() ||
    !t.isIdentifier(binding.path.node.id) ||
    !initializedBefore(binding.path, read)
  ) {
    return
  }
  if (!binding.path.node.init) return
  const init = binding.path.get('init') as NodePath
  const kind = initializerKind(init)
  if (kind) return kind

  const shape = literalShape(init)
  if (
    shape instanceof Map &&
    !binding.scope.hasGlobal('eval') &&
    !binding.path.parentPath.parentPath?.isExportDeclaration() &&
    binding.referencePaths.every((reference) => readsData(reference, shape))
  ) {
    return 'plain data'
  }
}

function isSharedFactory(callee: NodePath): boolean {
  if (callee.isIdentifier()) {
    const api = threadlyImport(callee.scope.getBinding(callee.node.name))
    return api === 'shared' || api === 'fixed' || api === 'mutex'
  }

  if (
    !callee.isMemberExpression() ||
    callee.node.computed ||
    !t.isIdentifier(callee.node.property) ||
    callee.node.property.name !== 'json'
  ) {
    return false
  }

  const object = unwrap(callee.get('object') as NodePath)
  return (
    object.isIdentifier() && threadlyImport(object.scope.getBinding(object.node.name)) === 'shared'
  )
}

export function initializerKind(path: NodePath): CaptureKind | undefined {
  path = unwrap(path)
  if (path.isIdentifier()) {
    const binding = path.scope.getBinding(path.node.name)
    if (binding) return captureKind(binding, path)
    if (['undefined', 'NaN', 'Infinity'].includes(path.node.name)) return 'primitive'
  }

  if (path.isCallExpression()) {
    const callee = unwrap(path.get('callee'))
    if (isSharedFactory(callee)) return 'shared'
    if (callee.isIdentifier()) {
      const hook = threadlyImport(callee.scope.getBinding(callee.node.name), REACT)
      if (hook === 'useSharedState' || hook === 'useSharedValue') return 'react state'
    }
  }

  if (
    path.isStringLiteral() ||
    path.isNumericLiteral() ||
    path.isBigIntLiteral() ||
    path.isBooleanLiteral() ||
    path.isNullLiteral()
  ) {
    return 'primitive'
  }
  if (
    path.isUnaryExpression() &&
    path.node.operator !== 'delete' &&
    initializerKind(path.get('argument')) === 'primitive'
  ) {
    return 'primitive'
  }
  if (
    (path.isBinaryExpression() || path.isLogicalExpression()) &&
    initializerKind(path.get('left') as NodePath) === 'primitive' &&
    initializerKind(path.get('right') as NodePath) === 'primitive'
  ) {
    return 'primitive'
  }
  if (
    path.isConditionalExpression() &&
    initializerKind(path.get('test')) === 'primitive' &&
    initializerKind(path.get('consequent')) === 'primitive' &&
    initializerKind(path.get('alternate')) === 'primitive'
  ) {
    return 'primitive'
  }
  if (
    path.isTemplateLiteral() &&
    path.get('expressions').every((part) => initializerKind(part) === 'primitive')
  ) {
    return 'primitive'
  }
}

function literalShape(path: NodePath): DataShape | undefined {
  path = unwrap(path)
  if (path.isObjectExpression()) {
    const shape = new Map<string, DataShape>()
    for (const property of path.get('properties')) {
      if (!property.isObjectProperty() || property.node.computed) return
      const key = staticKey(property.node.key, false)
      const value = literalShape(property.get('value'))
      if (key === undefined || key === '__proto__' || value === undefined) return
      shape.set(key, value)
    }
    return shape
  }
  if (path.isArrayExpression()) {
    const shape = new Map<string, DataShape>([['length', 'primitive']])
    for (const [index, element] of path.get('elements').entries()) {
      if (!element.node) return
      const value = literalShape(element as NodePath)
      if (value === undefined) return
      shape.set(String(index), value)
    }
    return shape
  }
  if (initializerKind(path) === 'primitive') return 'primitive'
}

function readsData(reference: NodePath, initial: DataShape): boolean {
  if (reference.findParent((parent) => parent.isTSType())) return true
  let shape = initial
  let path = reference
  while (path.parentPath) {
    const parent = path.parentPath
    if (path.key === 'expression' && unwrap(parent) !== parent) {
      path = parent
      continue
    }
    if (shape !== 'primitive') {
      if (
        (!parent.isMemberExpression() && !parent.isOptionalMemberExpression()) ||
        path.key !== 'object'
      ) {
        return false
      }
      const key = staticKey(parent.node.property, parent.node.computed)
      const field = key === undefined ? undefined : shape.get(key)
      if (field === undefined) return false
      shape = field
      path = parent
      continue
    }
    if (
      parent.isArrayPattern() ||
      parent.isObjectPattern() ||
      (parent.isObjectProperty() && parent.parentPath?.isObjectPattern() && path.key === 'value') ||
      (parent.isAssignmentPattern() && path.key === 'left') ||
      parent.isRestElement()
    ) {
      path = parent
      continue
    }
    return !(
      ((parent.isAssignmentExpression() ||
        parent.isForInStatement() ||
        parent.isForOfStatement()) &&
        path.key === 'left') ||
      parent.isUpdateExpression() ||
      (parent.isUnaryExpression() && parent.node.operator === 'delete')
    )
  }
  return false
}
