import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { REACT, importBinding, threadlyImport, unwrap, type WorkerImports } from './bindings.js'
import { checkDomAccess, type DomMode, type DomName } from './dom.js'
import { workerGlobals } from './globals.js'
import { captureKind, initializerKind } from './initializers.js'

export function collectWorkerImport(
  binding: Binding,
  identifier: t.Identifier,
  imports: WorkerImports,
  fail: (node: t.Node, reason: string) => never,
  reactHook: boolean,
) {
  const imported = importBinding(binding)
  if (!imported || !imported.parentPath.isImportDeclaration()) return false

  const declaration = imported.parentPath.node
  if (
    declaration.importKind === 'type' ||
    (t.isImportSpecifier(imported.node) && imported.node.importKind === 'type')
  ) {
    fail(identifier, `Type-only import "${identifier.name}" cannot be used as a worker value.`)
  }

  const source = declaration.source.value
  if (source === REACT || (reactHook && source === 'react')) {
    fail(identifier, 'React belongs on the host. Pass data to the worker instead.')
  }
  const api = threadlyImport(binding)
  if (api === 'thread' || api === 'actor') {
    fail(identifier, `Cannot use "${api}" inside an extracted worker.`)
  }

  let specifiers = imports.get(declaration)
  if (!specifiers) {
    specifiers = new Set()
    imports.set(declaration, specifiers)
  }
  specifiers.add(imported.node)
  return true
}

export function collectCaptures(
  root: NodePath,
  call: NodePath,
  imports: WorkerImports,
  fail: (node: t.Node, reason: string) => never,
  {
    dependencies,
    dom,
  }: {
    dependencies?: ReadonlySet<string>
    dom?: { names: Set<DomName>; mode: DomMode }
  } = {},
): t.Identifier[] {
  const captures = new Map<Binding, t.Identifier>()

  const checkWrite = (path: NodePath, target: t.Node) => {
    for (const identifier of writtenIdentifiers(target)) {
      const binding = path.scope.getBinding(identifier.name)
      if (!binding || !inside(binding.path, root)) {
        fail(identifier, `Cannot write to outer binding "${identifier.name}".`)
      }
    }
  }

  function checkCompound(target: NodePath) {
    const path = unwrap(target)
    if (path.isMemberExpression() && isSharedReference(path.get('object'), root, call)) {
      fail(
        target.node,
        'Compound updates on shared fields are not atomic. Use atomic operations or an explicit synchronized helper.',
      )
    }
  }

  root.traverse({
    ReferencedIdentifier(path) {
      if (!path.isIdentifier() || typePosition(path, root)) return
      const { name } = path.node
      const binding = path.scope.getBinding(name)
      if (!binding) {
        if (dom && (name === 'document' || name === 'window')) {
          if (dom.mode === 'facade') checkDomAccess(path, name, fail)

          dom.names.add(name)
          return
        }

        if (name === 'arguments' && localReceiver(path, root, true)) return
        if (!workerGlobals.has(name)) {
          fail(
            path.node,
            `Unknown worker binding "${name}". Pass it as an argument or import a worker-safe module.`,
          )
        }
        return
      }
      if (inside(binding.path, root)) return

      if (collectWorkerImport(binding, path.node, imports, fail, dependencies !== undefined)) return

      if (captures.has(binding)) return
      if (call.scope.getBinding(name) !== binding) {
        fail(path.node, `Cannot capture "${name}" through a shadowed binding at the call site.`)
      }
      const explicit = binding.constant && dependencies?.has(name)
      const kind = captureKind(binding, call)
      if ((!kind && !explicit) || (kind === 'react state' && !dependencies)) {
        fail(
          path.node,
          `Cannot capture "${name}". Use an initialized immutable primitive, plain literal data with read-only field access, a shared record, or an explicit argument.`,
        )
      }
      captures.set(binding, path.node)
    },

    AssignmentExpression(path) {
      checkWrite(path, path.node.left)
      if (path.node.operator !== '=') checkCompound(path.get('left'))
    },
    UpdateExpression(path) {
      checkCompound(path.get('argument'))
      checkWrite(path, path.node.argument)
    },
    ForInStatement(path) {
      checkWrite(path, path.node.left)
    },
    ForOfStatement(path) {
      checkWrite(path, path.node.left)
    },

    ThisExpression(path) {
      if (!localReceiver(path, root, false)) {
        fail(path.node, 'Cannot capture lexical this. Pass an explicit argument.')
      }
    },
    Super(path) {
      fail(path.node, 'Cannot extract a reference to super.')
    },
    PrivateName(path) {
      if (!hasLocalPrivateField(path, root)) {
        fail(path.node, 'Cannot capture a private class field.')
      }
    },
    ImportExpression(path) {
      fail(path.node, 'Dynamic imports are unsupported in extracted workers. Use a static import.')
    },

    MetaProperty(path) {
      if (path.node.meta.name === 'import') {
        fail(path.node, 'Cannot extract import.meta from the host module.')
      }
      if (path.node.meta.name === 'new' && !localReceiver(path, root, false)) {
        fail(path.node, 'Cannot capture lexical new.target.')
      }
    },
    'JSXElement|JSXFragment'(path) {
      fail(path.node, 'JSX is unsupported in extracted workers.')
    },
  })

  return [...captures.values()]
}

function inside(path: NodePath, root: NodePath): boolean {
  return path === root || Boolean(path.findParent((parent) => parent === root))
}

function typePosition(path: NodePath, root: NodePath): boolean {
  return Boolean(path.findParent((parent) => inside(parent, root) && parent.isTSType()))
}

function localReceiver(path: NodePath, root: NodePath, isArguments: boolean): boolean {
  for (let parent = path.parentPath; parent; parent = parent.parentPath) {
    if (parent.isFunction() && !parent.isArrowFunctionExpression()) {
      const key = parent.get('key')
      if (!Array.isArray(key) && (!key.node || !inside(path, key))) return true
    }
    if (!isArguments && (parent.isClassProperty() || parent.isClassPrivateProperty())) {
      if (parent.node.value && inside(path, parent.get('value') as NodePath)) return true
    }
    if (!isArguments && parent.isStaticBlock()) return true
    if (parent === root) break
  }
  return false
}

function writtenIdentifiers(target: t.Node): t.Identifier[] {
  if (t.isIdentifier(target)) return [target]
  if (t.isAssignmentPattern(target)) return writtenIdentifiers(target.left)
  if (t.isRestElement(target)) return writtenIdentifiers(target.argument)
  if (t.isArrayPattern(target)) {
    return target.elements.flatMap((element) => (element ? writtenIdentifiers(element) : []))
  }
  if (t.isObjectPattern(target)) {
    return target.properties.flatMap((property) =>
      writtenIdentifiers(t.isRestElement(property) ? property.argument : property.value),
    )
  }
  if (
    t.isTSAsExpression(target) ||
    t.isTSSatisfiesExpression(target) ||
    t.isTSTypeAssertion(target) ||
    t.isTSNonNullExpression(target) ||
    t.isParenthesizedExpression(target)
  ) {
    return writtenIdentifiers(target.expression)
  }
  return []
}

function isSharedReference(
  path: NodePath,
  root: NodePath,
  call: NodePath,
  seen = new Set<Binding>(),
): boolean {
  path = unwrap(path)
  if (path.isMemberExpression() || path.isOptionalMemberExpression()) {
    return isSharedReference(path.get('object') as NodePath, root, call, seen)
  }
  if (!path.isIdentifier()) return initializerKind(path) === 'shared'
  const binding = path.scope.getBinding(path.node.name)
  if (!binding || seen.has(binding)) return false
  if (!inside(binding.path, root)) {
    const kind = captureKind(binding, call)
    return kind === 'shared' || kind === 'react state'
  }
  if (
    !binding.constant ||
    binding.kind !== 'const' ||
    !binding.path.isVariableDeclarator() ||
    !t.isIdentifier(binding.path.node.id) ||
    !binding.path.node.init
  ) {
    return false
  }
  seen.add(binding)
  return isSharedReference(binding.path.get('init') as NodePath, root, call, seen)
}

function hasLocalPrivateField(path: NodePath<t.PrivateName>, root: NodePath) {
  let owner = path.findParent((parent) => parent.isClass())
  while (owner && inside(owner, root)) {
    if (
      owner.isClass() &&
      owner.node.body.body.some(
        (member) =>
          'key' in member &&
          t.isPrivateName(member.key) &&
          member.key.id.name === path.node.id.name,
      )
    ) {
      return true
    }
    owner = owner.findParent((parent) => parent.isClass())
  }
  return false
}
