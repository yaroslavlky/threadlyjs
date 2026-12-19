import * as t from '@babel/types'
import type { Actor, Extraction } from '../extraction/extract.js'
import { namedImport, ThreadlyCompileError } from '../module.js'

function actorRegistration({ id, factory, methods }: Actor) {
  const names = t.arrayExpression(methods.map((method) => t.stringLiteral(method)))
  const registration = t.objectExpression([
    t.objectProperty(t.identifier('create'), factory),
    t.objectProperty(t.identifier('methods'), names),
  ])

  return t.objectProperty(t.identifier(id), registration)
}

export function buildWorkerModule(
  program: t.Program,
  { tasks, actors, imports, bindings }: Extraction,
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

  const registries = [
    t.objectExpression(tasks.map(({ id, factory }) => t.objectProperty(t.identifier(id), factory))),
  ]
  if (actors.length) {
    registries.push(t.objectExpression(actors.map(actorRegistration)))
  }

  return t.program(
    [
      ...workerImports,
      namedImport([['expose', bindings.expose]]),
      t.expressionStatement(t.callExpression(bindings.expose, registries)),
    ],
    [],
    'module',
  )
}
