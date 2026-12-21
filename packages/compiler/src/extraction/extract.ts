import { createHash } from 'node:crypto'
import babelTraverse, { type NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import {
  REACT,
  initializedBefore,
  threadlyImport,
  unwrap,
  type WorkerImports,
} from '../analysis/bindings.js'
import { collectCaptures } from '../analysis/captures.js'
import type { DomMode, DomName } from '../analysis/dom.js'
import { extractHook } from './hooks.js'
import { actorMethods, classTarget, validateActor } from './actor.js'
import { ThreadlyCompileError } from '../module.js'

// Babel 7's CommonJS exports appear either directly or under default depending on the loader.
const traverse =
  (babelTraverse as typeof babelTraverse & { default?: typeof babelTraverse }).default ??
  babelTraverse

type Entry = {
  id: string
  hook?: boolean
  call: NodePath<t.CallExpression>
  captures: t.Identifier[]
  factory: t.ArrowFunctionExpression
}

type Task = Entry & { kind: 'task'; dom?: ReadonlySet<DomName> }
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
    hookTask: t.Identifier
    hookReducer: t.Identifier
    expose: t.Identifier
    shutdown: t.Identifier
    createDomBridge: t.Identifier
    getDom: t.Identifier
    domHandle: t.Identifier
  }
}

export function extractEntries(
  ast: t.File,
  source: string,
  filename: string,
  domMode: DomMode | false,
): Extraction | null {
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
        hookTask: path.scope.generateUidIdentifier('hookTask'),
        hookReducer: path.scope.generateUidIdentifier('hookReducer'),
        expose: path.scope.generateUidIdentifier('expose'),
        shutdown: path.scope.generateUidIdentifier('shutdown'),
        createDomBridge: path.scope.generateUidIdentifier('createDomBridge'),
        getDom: path.scope.generateUidIdentifier('getDom'),
        domHandle: path.scope.generateUidIdentifier('domHandle'),
      }
    },

    CallExpression(call) {
      const callee = unwrap(call.get('callee'))
      if (!callee.isIdentifier()) return

      const binding = callee.scope.getBinding(callee.node.name)
      const api = threadlyImport(binding)
      const hook = threadlyImport(binding, REACT)
      if (api !== 'thread' && api !== 'actor' && !hook) return

      const [first] = call.get('arguments')
      if (!first) return
      const argument = unwrap(first)

      if (hook) {
        if (hook !== 'useThread' && hook !== 'useThreadMemo' && hook !== 'useThreadReducer') return
        const result = extractHook(hook, call, argument, imports, fail)
        if (!result) {
          return fail(
            argument.node,
            'Use an inline function, a named function or a worker-safe import as the hook callback.',
          )
        }
        if (hook === 'useThreadReducer') {
          actors.push({
            ...result,
            kind: 'actor',
            hook: true,
            id: `actor${actors.length}_${revision}`,
            call,
            methods: ['dispatch'],
          })
        } else {
          tasks.push({
            ...result,
            kind: 'task',
            hook: true,
            id: `task${tasks.length}_${revision}`,
            call,
          })
        }
        return
      }

      if (api === 'thread') {
        if (!argument.isArrowFunctionExpression() && !argument.isFunctionExpression()) return
        if (argument.node.generator) fail(argument.node, 'Generator tasks are unsupported.')
        if (call.node.arguments.length !== 1) {
          fail(call.node, 'Extracted tasks accept exactly one function.')
        }

        const dom = new Set<DomName>()
        const captures = collectCaptures(
          argument,
          call,
          imports,
          fail,
          domMode ? { dom: { names: dom, mode: domMode } } : {},
        )

        const factory = t.arrowFunctionExpression(
          captures.map(({ name }) => t.identifier(name)),
          t.cloneNode(argument.node),
        )
        tasks.push({
          kind: 'task',
          id: `task${tasks.length}_${revision}`,
          call,
          captures,
          factory,
          dom,
        })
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
