import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import {
  resolveDependencies,
  type EntryOptions,
  type WorkerScope,
} from '../analysis/dependencies.js'

export function helperDeclarations(helpers: Set<Binding>): t.Statement[] {
  return [...helpers]
    .sort((a, b) => (a.path.node.start ?? 0) - (b.path.node.start ?? 0))
    .map(({ path }) => {
      if (path.isFunctionDeclaration()) return t.cloneNode(path.node)
      if (!path.isVariableDeclarator()) throw new TypeError('Expected a function binding')
      // Sibling declarators may have unrelated host side effects.
      return t.variableDeclaration('const', [t.cloneNode(path.node)])
    })
}

export function extractFactory(
  root: NodePath<
    | t.Identifier
    | t.FunctionDeclaration
    | t.ArrowFunctionExpression
    | t.FunctionExpression
    | t.Class
  >,
  call: NodePath,
  worker: WorkerScope,
  options: EntryOptions,
) {
  const { captures, local, reserved, hostRead } = resolveDependencies(root, call, worker, options)
  const callback = t.toExpression(t.cloneNode(root.node))
  const statements = helperDeclarations(local)
  const aliases: t.VariableDeclarator[] = []
  const params = [...captures.keys()].map((binding) => {
    const { name } = binding.identifier
    if (binding.scope.path.isProgram() || !reserved.has(name)) return t.identifier(name)

    // A caller's local capture may shadow an import, global or helper used by
    // a module function. Restore that name only around the original callback.
    const param = call.scope.generateUidIdentifier(name)
    aliases.push(t.variableDeclarator(t.identifier(name), t.cloneNode(param)))
    return param
  })

  let body: t.Expression | t.BlockStatement = callback
  if (statements.length || aliases.length) {
    const result = t.returnStatement(callback)
    if (aliases.length) {
      statements.push(t.blockStatement([t.variableDeclaration('const', aliases), result]))
    } else {
      statements.push(result)
    }
    body = t.blockStatement(statements)
  }

  return {
    hostRead,
    captures: [...captures.values()],
    factory: t.arrowFunctionExpression(params, body),
  }
}
