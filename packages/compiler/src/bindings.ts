import { dirname, resolve } from 'node:path'
import type { Binding, NodePath } from '@babel/traverse'
import * as t from '@babel/types'

export const THREADLY = 'threadly'

type ImportBinding = NodePath<
  t.ImportSpecifier | t.ImportDefaultSpecifier | t.ImportNamespaceSpecifier
>
export type WorkerImports = Map<t.ImportDeclaration, Set<ImportBinding['node']>>

const workerGlobals = new Set([
  'Array',
  'ArrayBuffer',
  'Atomics',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'Float32Array',
  'Float64Array',
  'Infinity',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'Promise',
  'RangeError',
  'ReferenceError',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'SyntaxError',
  'TextDecoder',
  'TextEncoder',
  'TypeError',
  'URL',
  'URLSearchParams',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'WeakMap',
  'WeakSet',
  'clearInterval',
  'clearTimeout',
  'console',
  'decodeURIComponent',
  'encodeURIComponent',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'performance',
  'queueMicrotask',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'undefined',
])

export class ThreadlyCompileError extends SyntaxError {
  readonly loc: { line: number; column: number }

  constructor(
    readonly filename: string,
    node: t.Node,
    reason: string,
  ) {
    const { line, column } = node.loc?.start ?? { line: 1, column: 0 }
    super(`${filename}:${line}:${column + 1}: ${reason}`)
    this.name = 'ThreadlyCompileError'
    this.loc = { line, column }
  }
}

function importBinding(binding: Binding): ImportBinding | undefined {
  const { path } = binding
  if (
    path.isImportSpecifier() ||
    path.isImportDefaultSpecifier() ||
    path.isImportNamespaceSpecifier()
  ) {
    return path
  }
}

export function threadlyImport(binding: Binding | undefined): string | undefined {
  const path = binding?.path
  if (!path?.isImportSpecifier() || !path.parentPath.isImportDeclaration()) return
  const declaration = path.parentPath.node
  if (
    declaration.source.value !== THREADLY ||
    declaration.importKind === 'type' ||
    path.node.importKind === 'type'
  ) {
    return
  }
  const { imported } = path.node
  return t.isIdentifier(imported) ? imported.name : imported.value
}

export function unwrap(path: NodePath): NodePath {
  while (
    path.isTSAsExpression() ||
    path.isTSSatisfiesExpression() ||
    path.isTSTypeAssertion() ||
    path.isTSNonNullExpression() ||
    path.isParenthesizedExpression()
  ) {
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

type CaptureKind = 'primitive' | 'shared'

function captureKind(binding: Binding, read: NodePath): CaptureKind | undefined {
  if (
    !binding.constant ||
    binding.kind !== 'const' ||
    !binding.path.isVariableDeclarator() ||
    !t.isIdentifier(binding.path.node.id) ||
    !initializedBefore(binding.path, read)
  ) {
    return
  }
  if (binding.path.node.init) return initializerKind(binding.path.get('init') as NodePath)
}

function initializerKind(path: NodePath): CaptureKind | undefined {
  path = unwrap(path)
  if (path.isIdentifier()) {
    const binding = path.scope.getBinding(path.node.name)
    if (binding) return captureKind(binding, path)
    if (['undefined', 'NaN', 'Infinity'].includes(path.node.name)) return 'primitive'
  }
  if (path.isCallExpression()) {
    const callee = unwrap(path.get('callee'))
    if (
      callee.isIdentifier() &&
      ['shared', 'fixed', 'mutex'].includes(
        threadlyImport(callee.scope.getBinding(callee.node.name)) ?? '',
      )
    ) {
      return 'shared'
    }
  }
  if (
    path.isStringLiteral() ||
    path.isNumericLiteral() ||
    path.isBigIntLiteral() ||
    path.isBooleanLiteral() ||
    path.isNullLiteral()
  )
    return 'primitive'
  if (
    path.isUnaryExpression() &&
    path.node.operator !== 'delete' &&
    initializerKind(path.get('argument')) === 'primitive'
  )
    return 'primitive'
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
  if (t.isArrayPattern(target))
    return target.elements.flatMap((element) => (element ? writtenIdentifiers(element) : []))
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
  )
    return writtenIdentifiers(target.expression)
  return []
}

export function collectCaptures(
  root: NodePath,
  call: NodePath,
  filename: string,
  imports: WorkerImports,
): t.Identifier[] {
  const captures = new Map<Binding, t.Identifier>()
  const fail = (node: t.Node, reason: string): never => {
    throw new ThreadlyCompileError(filename, node, reason)
  }
  const checkWrite = (path: NodePath, target: t.Node) => {
    for (const identifier of writtenIdentifiers(target)) {
      const binding = path.scope.getBinding(identifier.name)
      if (!binding || !inside(binding.path, root))
        fail(identifier, `Cannot write to outer binding "${identifier.name}".`)
    }
  }

  function checkCompound(path: NodePath, target: t.Node) {
    if (!t.isMemberExpression(target)) return
    let receiver = target.object
    while (t.isMemberExpression(receiver)) receiver = receiver.object
    if (!t.isIdentifier(receiver)) return
    const binding = path.scope.getBinding(receiver.name)
    if (binding && captureKind(binding, call) === 'shared')
      fail(
        target,
        'Compound updates on shared fields are not atomic. Use atomic operations or an explicit synchronized helper.',
      )
  }

  root.traverse({
    ReferencedIdentifier(path) {
      if (!path.isIdentifier() || typePosition(path, root)) return
      const { name } = path.node
      const binding = path.scope.getBinding(name)
      if (!binding) {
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

      const imported = importBinding(binding)
      if (imported && imported.parentPath.isImportDeclaration()) {
        const declaration = imported.parentPath.node
        if (
          declaration.importKind === 'type' ||
          (t.isImportSpecifier(imported.node) && imported.node.importKind === 'type')
        ) {
          fail(path.node, `Type-only import "${name}" cannot be used as a worker value.`)
        }
        const api = threadlyImport(binding)
        if (api === 'thread' || api === 'actor')
          fail(path.node, `Cannot use "${api}" inside an extracted worker.`)
        const source = declaration.source.value
        if (
          source.startsWith('.') &&
          modulePath(resolve(dirname(filename), source)) === modulePath(resolve(filename))
        ) {
          fail(path.node, 'Cannot import the host module from its extracted worker.')
        }
        let specifiers = imports.get(declaration)
        if (!specifiers) imports.set(declaration, (specifiers = new Set()))
        specifiers.add(imported.node)
        return
      }
      if (captures.has(binding)) return
      if (call.scope.getBinding(name) !== binding)
        fail(path.node, `Cannot capture "${name}" through a shadowed binding at the actor call.`)
      if (!captureKind(binding, call)) {
        fail(
          path.node,
          `Cannot capture "${name}". Use an initialized immutable primitive, a shared record, or an explicit argument.`,
        )
      }
      captures.set(binding, path.node)
    },
    AssignmentExpression(path) {
      checkWrite(path, path.node.left)
      if (path.node.operator !== '=') checkCompound(path, path.node.left)
    },
    UpdateExpression(path) {
      checkCompound(path, path.node.argument)
      checkWrite(path, path.node.argument)
    },
    ForInStatement(path) {
      checkWrite(path, path.node.left)
    },
    ForOfStatement(path) {
      checkWrite(path, path.node.left)
    },
    ThisExpression(path) {
      if (!localReceiver(path, root, false))
        fail(path.node, 'Cannot capture lexical this. Pass an explicit argument.')
    },
    Super(path) {
      fail(path.node, 'Cannot extract a reference to super.')
    },
    PrivateName(path) {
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
        )
          return
        owner = owner.findParent((parent) => parent.isClass())
      }
      fail(path.node, 'Cannot capture a private class field.')
    },
    ImportExpression(path) {
      fail(path.node, 'Dynamic imports are unsupported in extracted workers. Use a static import.')
    },
    MetaProperty(path) {
      if (path.node.meta.name === 'import')
        fail(path.node, 'Cannot extract import.meta from the host module.')
      if (path.node.meta.name === 'new' && !localReceiver(path, root, false))
        fail(path.node, 'Cannot capture lexical new.target.')
    },
    'JSXElement|JSXFragment'(path) {
      fail(path.node, 'JSX is unsupported in extracted workers.')
    },
  })
  return [...captures.values()]
}

function modulePath(path: string): string {
  return path.replace(/[?#].*$/, '').replace(/\.[cm]?[jt]sx?$/, '')
}
