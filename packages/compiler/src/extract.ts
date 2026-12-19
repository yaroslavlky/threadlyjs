import { createHash } from 'node:crypto'
import babelTraverse, { type NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import {
  collectCaptures,
  initializedBefore,
  staticKey,
  threadlyImport,
  unwrap,
  type WorkerImports,
} from './bindings.js'
import { ThreadlyCompileError } from './module.js'

// Babel 7's CommonJS exports appear either directly or under default depending on the loader.
const traverse =
  (babelTraverse as typeof babelTraverse & { default?: typeof babelTraverse }).default ??
  babelTraverse

type Entry = {
  id: string
  call: NodePath<t.CallExpression>
  captures: t.Identifier[]
  factory: t.ArrowFunctionExpression
}

type Task = Entry & { kind: 'task' }
export type Actor = Entry & { kind: 'actor'; methods: string[] }

export interface Extraction {
  tasks: Task[]
  actors: Actor[]
  imports: WorkerImports
  bindings: {
    source: t.Identifier
    worker: t.Identifier
    task: t.Identifier
    actor: t.Identifier
    expose: t.Identifier
    shutdown: t.Identifier
  }
}

function classTarget(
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

function validateActor(node: t.Class, filename: string) {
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

function actorMethods(node: t.Class, filename: string) {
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

export function extractEntries(ast: t.File, source: string, filename: string): Extraction | null {
  const tasks: Task[] = []
  const actors: Actor[] = []
  const imports: WorkerImports = new Map()
  const revision = createHash('sha256').update(source).digest('hex').slice(0, 12)
  let bindings: Extraction['bindings'] | undefined

  const fail = (node: t.Node, reason: string): never => {
    throw new ThreadlyCompileError(filename, node, reason)
  }

  traverse(ast, {
    Program(path) {
      bindings = {
        source: path.scope.generateUidIdentifier('threadlyWorker'),
        worker: path.scope.generateUidIdentifier('threadlyWorkerConstructor'),
        task: path.scope.generateUidIdentifier('bindTask'),
        actor: path.scope.generateUidIdentifier('bindActor'),
        expose: path.scope.generateUidIdentifier('expose'),
        shutdown: path.scope.generateUidIdentifier('shutdown'),
      }
    },

    CallExpression(call) {
      const callee = unwrap(call.get('callee'))
      if (!callee.isIdentifier()) return

      const api = threadlyImport(callee.scope.getBinding(callee.node.name))
      if (api !== 'thread' && api !== 'actor') return

      const [first] = call.get('arguments')
      if (!first) return
      const argument = unwrap(first)

      if (api === 'thread') {
        if (!argument.isArrowFunctionExpression() && !argument.isFunctionExpression()) return
        if (argument.node.generator) fail(argument.node, 'Generator tasks are unsupported.')
        if (call.node.arguments.length !== 1) {
          fail(call.node, 'Extracted tasks accept exactly one function.')
        }

        const captures = collectCaptures(argument, call, imports, fail)
        const factory = t.arrowFunctionExpression(
          captures.map(({ name }) => t.identifier(name)),
          t.cloneNode(argument.node),
        )
        tasks.push({ kind: 'task', id: `task${tasks.length}_${revision}`, call, captures, factory })
        return
      }

      const actor = classTarget(argument)
      if (!actor) return
      const { target, declaration } = actor
      if (declaration && !initializedBefore(declaration, call)) {
        fail(argument.node, 'Actor classes must be initialized before the call.')
      }

      validateActor(target.node, filename)
      const captures = collectCaptures(target, call, imports, fail)
      const methods = actorMethods(target.node, filename)
      const expression = t.toExpression(t.cloneNode(target.node))
      const factory = t.arrowFunctionExpression(
        captures.map(({ name }) => t.identifier(name)),
        expression,
      )
      actors.push({
        kind: 'actor',
        id: `actor${actors.length}_${revision}`,
        call,
        captures,
        factory,
        methods,
      })
    },
  })

  if (!bindings || (!tasks.length && !actors.length)) return null
  return { tasks, actors, imports, bindings }
}
