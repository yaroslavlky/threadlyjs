import type { NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { unwrap, type WorkerImports } from '../analysis/bindings.js'
import { collectCaptures, collectWorkerImport } from '../analysis/captures.js'

export function extractHook(
  hook: string,
  call: NodePath<t.CallExpression>,
  argument: NodePath,
  imports: WorkerImports,
  fail: (node: t.Node, reason: string) => never,
) {
  const dependencies = new Set<string>()
  if (hook === 'useThreadMemo') {
    const list = call.node.arguments[1]
    if (!t.isArrayExpression(list)) {
      fail(call.node, 'Use an inline dependency array for useThreadMemo.')
    }
    for (const item of list.elements) {
      if (t.isIdentifier(item)) dependencies.add(item.name)
    }
  }

  if (argument.isIdentifier()) {
    const binding = argument.scope.getBinding(argument.node.name)
    if (!binding) return
    if (collectWorkerImport(binding, argument.node, imports, fail, true)) {
      return { captures: [], factory: t.arrowFunctionExpression([], t.cloneNode(argument.node)) }
    }
    if (!binding.constant) return
    if (binding.path.isFunctionDeclaration()) {
      argument = binding.path
    } else if (binding.path.isVariableDeclarator() && binding.path.node.init) {
      argument = unwrap(binding.path.get('init') as NodePath)
    }
  }

  if (
    !argument.isFunctionDeclaration() &&
    !argument.isFunctionExpression() &&
    !argument.isArrowFunctionExpression()
  ) {
    return
  }
  if (argument.node.generator) fail(argument.node, 'Generator tasks are unsupported.')
  const captures = collectCaptures(argument, call, imports, fail, { dependencies })
  const callback = t.toExpression(t.cloneNode(argument.node))
  const factory = t.arrowFunctionExpression(
    captures.map(({ name }) => t.identifier(name)),
    callback,
  )
  return { captures, factory }
}
