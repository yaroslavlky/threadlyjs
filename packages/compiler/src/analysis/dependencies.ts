import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { initializedBefore, unwrap, type WorkerImports } from './bindings.js'
import { checkCapture, collectWorkerImport, visitReferences, type Fail } from './captures.js'
import { workerGlobals } from './globals.js'

export type DomName = 'window' | 'document'

export interface WorkerScope {
  imports: WorkerImports
  helpers: Set<Binding>
  functions: Map<Binding, ModuleFunction | undefined>
  fail: Fail
}

export interface EntryOptions {
  api: string
  dependencies?: ReadonlySet<Binding>
  dom?: Set<DomName>
}

type ModuleFunction = NodePath<t.Function> | 'alias cycle'

function functionInitializer(binding: Binding | undefined) {
  if (!binding?.scope.path.isProgram()) return
  const { path } = binding
  if (path.isFunctionDeclaration() && !path.node.declare && path.node.body) return path
  if (!path.isVariableDeclarator() || !t.isIdentifier(path.node.id) || !path.node.init) return
  const init = unwrap(path.get('init') as NodePath)
  if (init.isFunction() || init.isIdentifier()) return init
}

// Cache lexical shape, not eligibility: mutable functions still get a diagnostic,
// while thread(entry) and imported registrations stay untouched.
export function moduleFunction(binding: Binding | undefined, { functions }: WorkerScope) {
  const chain = new Set<Binding>()
  let result: ModuleFunction | undefined
  while (binding) {
    if (functions.has(binding)) {
      result = functions.get(binding)
      break
    }
    if (chain.has(binding)) {
      result = 'alias cycle'
      break
    }
    chain.add(binding)
    const init = functionInitializer(binding)
    if (init?.isFunction()) {
      result = init
      break
    }
    if (!init?.isIdentifier()) break
    binding = init.scope.getBinding(init.node.name)
  }
  for (const link of chain) functions.set(link, result)
  return result
}

function checkHelperUse(binding: Binding, reference: NodePath<t.Identifier>, fail: Fail) {
  const { name } = reference.node
  if (!binding.constant || (binding.path.isVariableDeclarator() && binding.kind !== 'const')) {
    fail(
      reference.node,
      `Cannot capture "${name}". The function binding is mutable. Use an immutable module function and pass changing data as arguments.`,
    )
  }

  // Function properties installed on the host are absent from copied declarations.
  const uses = new Set([reference])
  for (const use of uses) {
    let value: NodePath = use
    while (value.parentPath && unwrap(value.parentPath) === use) value = value.parentPath
    const parent = value.parentPath
    let target: t.Node | undefined
    if (parent?.isVariableDeclarator() && value.key === 'init') target = parent.node.id
    if (parent?.isAssignmentExpression() && value.key === 'right') target = parent.node.left
    if (parent && t.isIdentifier(target)) {
      if (parent.scope.path.isProgram()) continue
      const local = parent.scope.getBinding(target.name)
      for (const path of local?.referencePaths ?? []) {
        if (path.isIdentifier()) uses.add(path)
      }
      continue
    }
    if (
      t.isPattern(target) ||
      (value.key === 'object' &&
        (parent?.isMemberExpression() || parent?.isOptionalMemberExpression()))
    ) {
      fail(
        use.node,
        `Cannot capture properties of function "${name}". Pass the value as an argument.`,
      )
    }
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
    if (!chain.length && !t.isIdentifier(node)) return worker.fail(node, reason)
    const names = [api, ...chain.map((binding) => binding.identifier.name)]
    if (t.isIdentifier(node) && names.at(-1) !== node.name) names.push(node.name)
    return worker.fail(node, `${reason} Dependency chain: ${names.join(' -> ')}.`)
  }

  function visitHelper(
    path: NodePath<t.Identifier>,
    binding: Binding,
    helper: ModuleFunction,
    alias?: Binding,
  ) {
    checkHelperUse(binding, path, fail)
    // A function passed as a value can escape to user code. Keep its identity local.
    if (!alias && path !== root && !(path.parentPath.isCallExpression() && path.key === 'callee')) {
      local.add(binding)
    }
    if (alias) {
      // Alias and target must move together when either one needs factory-local identity.
      callers.get(alias)!.add(binding)
      if (binding.path.isVariableDeclarator() && !initializedBefore(binding.path, path)) {
        fail(path.node, `Initialize "${path.node.name}" before alias "${alias.identifier.name}".`)
      }
    }

    const caller = chain.at(-1)
    const parents = callers.get(binding)
    if (parents) {
      if (caller) parents.add(caller)
      return
    }

    if (path === root && helper !== 'alias cycle' && helper.node.generator) {
      fail(path.node, 'Generator tasks are unsupported.')
    }
    if (!alias && binding.path.isVariableDeclarator() && !initializedBefore(binding.path, call)) {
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
    const init = functionInitializer(binding)
    if (init?.isIdentifier()) {
      reference(init, init.scope.getBinding(init.node.name), binding)
    } else if (init) {
      visitReferences(init, call, fail, reference, binding)
    }
    chain.pop()
  }

  function reference(path: NodePath<t.Identifier>, binding: Binding | undefined, alias?: Binding) {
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
    const helper = moduleFunction(binding, worker)
    if (helper) return visitHelper(path, binding, helper, alias)

    if (caller) local.add(caller)
    if (captures.has(binding)) return
    checkCapture(binding, path.node, call, fail, api, dependencies)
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
