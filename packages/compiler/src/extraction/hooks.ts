import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { importBinding, unwrap } from '../analysis/bindings.js'
import { moduleFunction, type WorkerScope } from '../analysis/dependencies.js'
import { extractFactory } from '../generation/factory.js'

export function extractHook(
  hook: string,
  call: NodePath<t.CallExpression>,
  argument: NodePath,
  worker: WorkerScope,
) {
  const dependencies = new Set<Binding>()
  if (hook === 'useThreadMemo') {
    const list = call.node.arguments[1]
    if (!t.isArrayExpression(list)) {
      return worker.fail(call.node, 'Use an inline dependency array for useThreadMemo.')
    }
    for (const item of list.elements) {
      if (!t.isIdentifier(item)) continue
      const binding = call.scope.getBinding(item.name)
      if (binding) dependencies.add(binding)
    }
  }

  const options = { api: hook, dependencies }
  if (argument.isIdentifier()) {
    const binding = argument.scope.getBinding(argument.node.name)
    if (!binding) return
    if (importBinding(binding) || moduleFunction(binding, worker)) {
      return extractFactory(argument, call, worker, options)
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
  if (argument.node.generator) worker.fail(argument.node, 'Generator tasks are unsupported.')
  return extractFactory(argument, call, worker, options)
}
