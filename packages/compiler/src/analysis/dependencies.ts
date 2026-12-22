import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { initializedBefore, unwrap, type WorkerImports } from './bindings.js'
import { checkCapture, collectWorkerImport, visitReferences, type Fail } from './captures.js'
import { workerGlobals } from './globals.js'

export type DomName = 'window' | 'document'

export interface WorkerScope {
  imports: WorkerImports
  helpers: Set<Binding>
  fail: Fail
}

export interface EntryOptions {
  api: string
  dependencies?: ReadonlySet<Binding>
  dom?: Set<DomName>
}

// Recognize the shape separately from eligibility so a mutable function gets
// a diagnostic, while thread(entry) and imported registrations stay untouched.
export function moduleFunction(binding: Binding | undefined) {
  if (!binding?.scope.path.isProgram()) return
  const { path } = binding
  if (path.isFunctionDeclaration() && !path.node.declare && path.node.body) return path
  if (!path.isVariableDeclarator() || !t.isIdentifier(path.node.id) || !path.node.init) return
  const init = unwrap(path.get('init') as NodePath)
  if (init.isArrowFunctionExpression() || init.isFunctionExpression()) return init
}

function checkHelperUse(binding: Binding, reference: NodePath<t.Identifier>, fail: Fail) {
  const { name } = reference.node
  if (!binding.constant || (binding.path.isVariableDeclarator() && binding.kind !== 'const')) {
    fail(reference.node, `Cannot capture "${name}". Use an immutable module function.`)
  }

  // A function declaration alone cannot reproduce properties installed on the host.
  let value: NodePath = reference
  while (value.parentPath && unwrap(value.parentPath) === reference) value = value.parentPath
  const parent = value.parentPath
  if (
    value.key === 'object' &&
    (parent?.isMemberExpression() || parent?.isOptionalMemberExpression())
  ) {
    fail(
      reference.node,
      `Cannot capture properties of function "${name}". Pass the value as an argument.`,
    )
  }
}

export function resolveDependencies(
  root: NodePath,
  call: NodePath,
  worker: WorkerScope,
  { api, dependencies, dom }: EntryOptions,
) {
  const captures = new Map<Binding, t.Identifier>()
  const callers = new Map<Binding, Set<Binding>>()
  const local = new Set<Binding>()
  const reserved = new Set<string>()
  const chain: Binding[] = []
  let hostRead: t.Identifier | undefined

  const fail: Fail = (node, reason) => {
    if (!chain.length) return worker.fail(node, reason)
    const names = [api, ...chain.map((binding) => binding.identifier.name)]
    if (t.isIdentifier(node) && names.at(-1) !== node.name) names.push(node.name)
    return worker.fail(node, `${reason} Dependency chain: ${names.join(' -> ')}.`)
  }

  function visitHelper(
    path: NodePath<t.Identifier>,
    binding: Binding,
    helper: NodePath<t.Function>,
  ) {
    checkHelperUse(binding, path, fail)
    // A function passed as a value can escape to user code. Keep its identity local.
    if (path !== root && !(path.parentPath.isCallExpression() && path.key === 'callee')) {
      local.add(binding)
    }
    const caller = chain.at(-1)
    const parents = callers.get(binding)
    if (parents) {
      if (caller) parents.add(caller)
      return
    }

    if (path === root && helper.node.generator) fail(path.node, 'Generator tasks are unsupported.')
    if (binding.path.isVariableDeclarator() && !initializedBefore(binding.path, call)) {
      // A component may run before or after module initialization. For a direct
      // callback the host already reads the identifier, so preserve that TDZ check.
      if (path === root && call.getFunctionParent()) {
        hostRead = path.node
      } else {
        fail(path.node, `Cannot capture "${path.node.name}". Initialize it before the ${api} call.`)
      }
    }

    // Record the binding before descending so recursive calls only add an edge.
    callers.set(binding, new Set(caller ? [caller] : []))
    chain.push(binding)
    visitReferences(helper, call, fail, reference, binding)
    chain.pop()
  }

  function reference(path: NodePath<t.Identifier>, binding: Binding | undefined) {
    const { name } = path.node
    const caller = chain.at(-1)
    if (caller || binding?.scope.path.isProgram()) reserved.add(name)

    if (!binding) {
      if (dom && (name === 'document' || name === 'window')) {
        dom.add(name)
        if (caller) local.add(caller)
      } else if (!workerGlobals.has(name)) {
        fail(
          path.node,
          `Unknown worker binding "${name}". Pass it as an argument or import a worker-safe module.`,
        )
      }
      return
    }

    if (collectWorkerImport(binding, path.node, worker.imports, fail, dependencies !== undefined)) {
      return
    }
    const helper = moduleFunction(binding)
    if (helper) return visitHelper(path, binding, helper)

    if (caller) local.add(caller)
    if (captures.has(binding)) return
    checkCapture(binding, path.node, call, fail, dependencies)
    captures.set(binding, path.node)
  }

  if (root.isIdentifier()) {
    reference(root, root.scope.getBinding(root.node.name))
  } else {
    visitReferences(root, call, fail, reference)
  }

  // Propagate through cycles only after all edges are known. Set iteration
  // includes newly added callers, even when the dependency was visited first.
  for (const binding of local) {
    for (const caller of callers.get(binding) ?? []) local.add(caller)
  }
  for (const binding of callers.keys()) {
    if (!local.has(binding)) worker.helpers.add(binding)
  }
  return { captures, local, reserved, hostRead }
}
