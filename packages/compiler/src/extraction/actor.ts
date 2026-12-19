import type { NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { staticKey, unwrap } from '../analysis/bindings.js'
import { ThreadlyCompileError } from '../module.js'

export function classTarget(
  argument: NodePath,
): { target: NodePath<t.Class>; declaration?: NodePath } | undefined {
  if (argument.isClassExpression()) return { target: argument }
  if (!argument.isIdentifier()) return

  const binding = argument.scope.getBinding(argument.node.name)
  if (binding?.constant && binding.path.isClassDeclaration() && !binding.path.node.declare) {
    return { target: binding.path, declaration: binding.path }
  }

  if (
    binding?.constant &&
    binding.kind === 'const' &&
    binding.path.isVariableDeclarator() &&
    binding.path.node.init
  ) {
    const init = unwrap(binding.path.get('init') as NodePath)
    if (init.isClassExpression()) return { target: init, declaration: binding.path }
  }
}

export function validateActor(node: t.Class, filename: string) {
  const unsupported = node.body.body.some((member) => {
    if (t.isStaticBlock(member)) return true
    if ('computed' in member && member.computed) return true
    if ('decorators' in member && member.decorators?.length) return true

    const field =
      t.isClassProperty(member) ||
      t.isClassPrivateProperty(member) ||
      t.isClassAccessorProperty(member)
    return field && member.static
  })

  if (node.superClass || node.decorators?.length || unsupported) {
    throw new ThreadlyCompileError(
      filename,
      node,
      'Actor classes cannot use inheritance, decorators, computed names, or static initialization.',
    )
  }
}

export function actorMethods(node: t.Class, filename: string) {
  const methods = new Set<string>()

  for (const member of node.body.body) {
    if (!t.isClassMethod(member) || member.static) continue

    const name = staticKey(member.key, member.computed)
    if (name === undefined) continue

    if (
      member.kind !== 'method' ||
      member.accessibility === 'private' ||
      member.accessibility === 'protected'
    ) {
      methods.delete(name)
      continue
    }

    if (name === 'then' || name === 'dispose') {
      throw new ThreadlyCompileError(filename, member.key, `Actor method "${name}" is reserved.`)
    }

    methods.add(name)
  }

  return [...methods]
}
