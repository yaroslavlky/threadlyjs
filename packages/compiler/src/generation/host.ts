import * as t from '@babel/types'
import type { Extraction } from '../extraction/extract.js'
import type { CompileOptions } from '../compile.js'
import { namedImport, ThreadlyCompileError } from '../module.js'

function workerSource(
  bindings: Extraction['bindings'],
  specifier: string,
  options: CompileOptions,
) {
  const path = t.stringLiteral(specifier)
  if (!options.workerUrl) {
    const local = options.workerConstructor ? bindings.worker : bindings.source
    return t.importDeclaration([t.importDefaultSpecifier(local)], path)
  }

  const base = t.memberExpression(
    t.metaProperty(t.identifier('import'), t.identifier('meta')),
    t.identifier('url'),
  )
  const url = t.newExpression(t.identifier('URL'), [path, base])
  return t.variableDeclaration('const', [t.variableDeclarator(bindings.source, url)])
}

function disposeOnHotReload(shutdown: t.Identifier) {
  const hot = t.memberExpression(
    t.metaProperty(t.identifier('import'), t.identifier('meta')),
    t.identifier('hot'),
  )
  const dispose = t.memberExpression(t.cloneNode(hot), t.identifier('dispose'))
  return t.ifStatement(hot, t.expressionStatement(t.callExpression(dispose, [shutdown])))
}

export function transformHostModule(
  program: t.Program,
  { tasks, actors, bindings }: Extraction,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions,
) {
  const helperImports: [string, t.Identifier][] = []
  if (tasks.length) helperImports.push(['bindTask', bindings.task])
  if (actors.length) helperImports.push(['bindActor', bindings.actor])
  if (options.hotReload) helperImports.push(['shutdown', bindings.shutdown])

  // Replace inner calls first so an actor keeps any transformed constructor arguments.
  const replacements = [...tasks, ...actors].sort(
    (a, b) => (b.call.node.start ?? 0) - (a.call.node.start ?? 0),
  )
  for (const { kind, id, call, captures } of replacements) {
    const replacement = t.callExpression(bindings[kind], [
      bindings.source,
      t.stringLiteral(id),
      t.arrayExpression(captures.map((capture) => t.cloneNode(capture))),
      ...(kind === 'actor' ? call.node.arguments.slice(1) : []),
    ])
    call.replaceWith(t.inherits(replacement, call.node))
  }

  if (
    options.workerUrl &&
    program.body.some((statement) => t.getOuterBindingIdentifiers(statement).URL)
  ) {
    throw new ThreadlyCompileError(
      filename,
      program,
      'Rename the local URL binding for Node worker resolution.',
    )
  }

  const prelude: t.Statement[] = [
    workerSource(bindings, workerSpecifier, options),
    namedImport(helperImports),
  ]

  if (options.workerConstructor) {
    const factory = t.arrowFunctionExpression([], t.newExpression(bindings.worker, []))
    prelude.push(t.variableDeclaration('const', [t.variableDeclarator(bindings.source, factory)]))
  }

  program.body.unshift(...prelude)
  if (options.hotReload) program.body.push(disposeOnHotReload(bindings.shutdown))
}
