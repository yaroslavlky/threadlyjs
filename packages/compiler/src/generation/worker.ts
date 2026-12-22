import * as t from '@babel/types'
import { domFactory } from './dom.js'
import { helperDeclarations } from './factory.js'
import type { Actor, Extraction } from '../extraction/extract.js'
import { namedImport, ThreadlyCompileError } from '../module.js'

function actorRegistration({ id, factory, methods, hook }: Actor, reducer: t.Identifier) {
  const names = t.arrayExpression(methods.map((method) => t.stringLiteral(method)))
  const registration = t.objectExpression([
    t.objectProperty(t.identifier('create'), hook ? t.callExpression(reducer, [factory]) : factory),
    t.objectProperty(t.identifier('methods'), names),
  ])

  return t.objectProperty(t.identifier(id), registration)
}

export function buildWorkerModule(
  program: t.Program,
  { tasks, actors, imports, helpers: moduleHelpers, bindings }: Extraction,
  filename: string,
) {
  const workerImports: t.ImportDeclaration[] = []
  for (const statement of program.body) {
    if (!t.isImportDeclaration(statement)) continue
    if (!statement.specifiers.length && statement.importKind !== 'type') {
      throw new ThreadlyCompileError(
        filename,
        statement,
        'Move side-effect imports to an explicit host or worker module.',
      )
    }

    const used = imports.get(statement)
    if (used) {
      const declaration = t.cloneNode(statement)
      declaration.specifiers = statement.specifiers
        .filter((specifier) => used.has(specifier))
        .map((specifier) => t.cloneNode(specifier))
      workerImports.push(declaration)
    }
  }

  const helpers: [string, t.Identifier][] = []
  if (tasks.some((task) => task.hook)) helpers.push(['hookTask', bindings.hookTask])
  if (actors.some((actor) => actor.hook)) helpers.push(['hookReducer', bindings.hookReducer])
  if (helpers.length) workerImports.push(namedImport(helpers, '@threadlyjs/react/worker'))

  if (tasks.some((task) => task.dom?.size)) {
    workerImports.push(namedImport([['getDom', bindings.getDom]], '@threadlyjs/browser'))
  }

  const registries = [
    t.objectExpression(
      tasks.map(({ id, factory, hook, dom }) => {
        const handler = dom?.size ? domFactory(factory, dom, bindings) : factory
        const create = hook ? t.callExpression(bindings.hookTask, [handler]) : handler

        return t.objectProperty(t.identifier(id), create)
      }),
    ),
  ]
  if (actors.length) {
    registries.push(
      t.objectExpression(actors.map((actor) => actorRegistration(actor, bindings.hookReducer))),
    )
  }

  return t.program(
    [
      ...workerImports,
      namedImport([['expose', bindings.expose]]),
      ...helperDeclarations(moduleHelpers),
      t.expressionStatement(t.callExpression(bindings.expose, registries)),
    ],
    [],
    'module',
  )
}
