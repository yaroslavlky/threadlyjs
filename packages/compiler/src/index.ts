import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import babelGenerate from '@babel/generator'
import { parse } from '@babel/parser'
import babelTraverse from '@babel/traverse'
import type { NodePath } from '@babel/traverse'
import * as t from '@babel/types'
import { collectCaptures, initializedBefore, THREADLY, threadlyImport, unwrap } from './bindings.js'
import type { WorkerImports } from './bindings.js'

// Babel 7's CommonJS exports appear either directly or under default depending on the loader.
const generate =
  (babelGenerate as typeof babelGenerate & { default?: typeof babelGenerate }).default ??
  babelGenerate
const traverse =
  (babelTraverse as typeof babelTraverse & { default?: typeof babelTraverse }).default ??
  babelTraverse

interface SourceMap {
  version: number
  file?: string | undefined
  sources: string[]
  names: string[]
  mappings: string
  sourceRoot?: string | undefined
  sourcesContent?: string[] | undefined
}
export interface Compilation {
  code: string
  map: SourceMap
  workerCode: string
  workerMap: SourceMap
}

export interface CompileOptions {
  workerConstructor?: boolean
  workerUrl?: boolean
  hotReload?: boolean
}

export class ThreadlyCompileError extends SyntaxError {
  readonly loc: { line: number; column: number }

  constructor(
    readonly filename: string,
    node: { loc?: { start: { line: number; column: number } } | null | undefined },
    reason: string,
  ) {
    const { line, column } = node.loc?.start ?? { line: 1, column: 0 }
    super(`${filename}:${line}:${column + 1}: ${reason}`)
    this.name = 'ThreadlyCompileError'
    this.loc = { line, column }
  }
}

type Extracted = {
  id: string
  call: NodePath<t.CallExpression>
  captures: t.Identifier[]
  factory: t.ArrowFunctionExpression
}

function parseModule(source: string, filename: string) {
  return parse(source, {
    sourceType: 'module',
    sourceFilename: filename,
    createImportExpressions: true,
    plugins: [
      ...(/\.[cm]?tsx?$/.test(filename) ? ['typescript' as const] : []),
      ...(/\.[jt]sx$/.test(filename) ? ['jsx' as const] : []),
    ],
  })
}

function staticDependency(statement: t.Statement): string | undefined {
  // Inline type specifiers can leave a side-effect import with verbatimModuleSyntax.
  if (t.isImportDeclaration(statement) && statement.importKind !== 'type')
    return statement.source.value
  if (
    (t.isExportNamedDeclaration(statement) || t.isExportAllDeclaration(statement)) &&
    statement.exportKind !== 'type'
  )
    return statement.source?.value
}

const scriptExtensions = ['.js', '.ts', '.jsx', '.tsx', '.mjs', '.mts', '.cjs', '.cts']
const relativeModule = /^\.\.?\//
const typeScriptExtension: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

function assertWorkerImports(filename: string, imports: Iterable<t.ImportDeclaration>) {
  const roots = [...imports].filter((declaration) => relativeModule.test(declaration.source.value))
  if (!roots.length) return
  const host = resolve(filename)
  const realHost = statSync(host, { throwIfNoEntry: false })?.isFile() ? realpathSync(host) : host
  const visited = new Set<string>()

  function reachesHost(importer: string, specifier: string): string[] | undefined {
    if (!relativeModule.test(specifier)) return
    const path = resolve(dirname(importer), specifier.replace(/[?#].*$/, ''))
    const ext = extname(path)
    if (ext && !scriptExtensions.includes(ext)) return
    const candidates = [
      path,
      ...(ext
        ? (typeScriptExtension[ext] ?? []).map(
            (extension) => path.slice(0, -ext.length) + extension,
          )
        : scriptExtensions.flatMap((extension) => [
            path + extension,
            resolve(path, 'index' + extension),
          ])),
    ]
    for (const candidate of candidates) {
      if (candidate === host || candidate === realHost) return [specifier]
      if (!statSync(candidate, { throwIfNoEntry: false })?.isFile()) continue
      const file = realpathSync(candidate)
      if (file === realHost) return [specifier]
      if (visited.has(file)) return
      visited.add(file)
      const dependency = parseModule(readFileSync(file, 'utf8'), file)
      for (const statement of dependency.program.body) {
        const source = staticDependency(statement)
        const chain = source && reachesHost(file, source)
        if (chain) return [specifier, ...chain]
      }
      return
    }
  }

  for (const declaration of roots) {
    let chain: string[] | undefined
    try {
      chain = reachesHost(host, declaration.source.value)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new ThreadlyCompileError(
        filename,
        declaration,
        `Cannot inspect worker imports. ${reason}`,
      )
    }
    if (chain)
      throw new ThreadlyCompileError(
        filename,
        declaration,
        `Cannot import the host module from its extracted worker (${chain.join(' -> ')}).`,
      )
  }
}

function namedImport(
  names: readonly [exported: string, local: t.Identifier][],
): t.ImportDeclaration {
  return t.importDeclaration(
    names.map(([exported, local]) => t.importSpecifier(local, t.identifier(exported))),
    t.stringLiteral(THREADLY),
  )
}

function classTarget(
  argument: NodePath,
): { target: NodePath<t.Class>; declaration?: NodePath } | undefined {
  if (argument.isClassExpression()) return { target: argument }
  if (!argument.isIdentifier()) return
  const binding = argument.scope.getBinding(argument.node.name)
  if (binding?.constant && binding.path.isClassDeclaration() && !binding.path.node.declare)
    return { target: binding.path, declaration: binding.path }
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

export function compile(
  source: string,
  filename: string,
  workerSpecifier: string,
  options: CompileOptions = {},
): Compilation | null {
  if (!source.includes(THREADLY) && !source.includes('\\')) return null
  const ast = parseModule(source, filename)
  const tasks: Extracted[] = []
  const actors: (Extracted & { methods: string[] })[] = []
  const imports: WorkerImports = new Map()
  const revision = createHash('sha256').update(source).digest('hex').slice(0, 12)
  let bindings:
    | {
        source: t.Identifier
        worker: t.Identifier
        task: t.Identifier
        actor: t.Identifier
        expose: t.Identifier
        shutdown: t.Identifier
      }
    | undefined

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
      const fail = (node: t.Node, reason: string): never => {
        throw new ThreadlyCompileError(filename, node, reason)
      }

      if (api === 'thread') {
        if (!argument.isArrowFunctionExpression() && !argument.isFunctionExpression()) return
        if (argument.node.generator) fail(argument.node, 'Generator tasks are unsupported.')
        if (call.node.arguments.length !== 1)
          fail(call.node, 'Extracted tasks accept exactly one function.')
        const captures = collectCaptures(argument, call, imports, fail)
        const factory = t.arrowFunctionExpression(
          captures.map(({ name }) => t.identifier(name)),
          t.cloneNode(argument.node),
        )
        tasks.push({ id: `task${tasks.length}_${revision}`, call, captures, factory })
      } else {
        const actor = classTarget(argument)
        if (!actor) return
        const { target, declaration } = actor
        if (declaration && !initializedBefore(declaration, call))
          fail(argument.node, 'Actor classes must be initialized before the call.')
        if (
          target.node.superClass ||
          target.node.decorators?.length ||
          target.node.body.body.some(
            (member) =>
              t.isStaticBlock(member) ||
              ('computed' in member && member.computed) ||
              ('decorators' in member && member.decorators?.length) ||
              ((t.isClassProperty(member) ||
                t.isClassPrivateProperty(member) ||
                t.isClassAccessorProperty(member)) &&
                member.static),
          )
        )
          fail(
            target.node,
            'Actor classes cannot use inheritance, decorators, computed names, or static initialization.',
          )
        const captures = collectCaptures(target, call, imports, fail)
        const methods = new Set<string>()
        for (const member of target.node.body.body) {
          if (!t.isClassMethod(member) || member.static) continue
          const { key } = member
          const name = t.isIdentifier(key)
            ? key.name
            : t.isStringLiteral(key) || t.isNumericLiteral(key)
              ? String(key.value)
              : undefined
          if (name === undefined) continue
          if (
            member.kind !== 'method' ||
            member.accessibility === 'private' ||
            member.accessibility === 'protected'
          ) {
            methods.delete(name)
            continue
          }
          if (name === 'then' || name === 'dispose')
            fail(key, `Actor method "${name}" is reserved.`)
          methods.add(name)
        }
        const expression = t.toExpression(t.cloneNode(target.node))
        const factory = t.arrowFunctionExpression(
          captures.map(({ name }) => t.identifier(name)),
          expression,
        )
        actors.push({
          id: `actor${actors.length}_${revision}`,
          call,
          captures,
          factory,
          methods: [...methods],
        })
      }
    },
  })
  if ((!tasks.length && !actors.length) || !bindings) return null
  assertWorkerImports(filename, imports.keys())

  const workerImports: t.ImportDeclaration[] = []
  for (const statement of ast.program.body) {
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
    registries.push(
      t.objectExpression(
        actors.map(({ id, factory, methods }) =>
          t.objectProperty(
            t.identifier(id),
            t.objectExpression([
              t.objectProperty(t.identifier('create'), factory),
              t.objectProperty(
                t.identifier('methods'),
                t.arrayExpression(methods.map((method) => t.stringLiteral(method))),
              ),
            ]),
          ),
        ),
      ),
    )
  }
  const worker = t.program(
    [
      ...workerImports,
      namedImport([['expose', bindings.expose]]),
      t.expressionStatement(t.callExpression(bindings.expose, registries)),
    ],
    [],
    'module',
  )

  const helperImports: [string, t.Identifier][] = []
  if (tasks.length) helperImports.push(['bindTask', bindings.task])
  if (actors.length) helperImports.push(['bindActor', bindings.actor])
  if (options.hotReload) helperImports.push(['shutdown', bindings.shutdown])
  const replacements = [...tasks, ...actors].sort(
    (a, b) => (b.call.node.start ?? 0) - (a.call.node.start ?? 0),
  )
  for (const { id, call, captures } of replacements) {
    const actor = id.startsWith('actor')
    const replacement = t.callExpression(actor ? bindings.actor : bindings.task, [
      bindings.source,
      t.stringLiteral(id),
      t.arrayExpression(captures.map((capture) => t.cloneNode(capture))),
      ...(actor ? call.node.arguments.slice(1) : []),
    ])
    call.replaceWith(t.inherits(replacement, call.node))
  }
  if (
    options.workerUrl &&
    ast.program.body.some((statement) => t.getOuterBindingIdentifiers(statement).URL)
  )
    throw new ThreadlyCompileError(
      filename,
      ast.program,
      'Rename the local URL binding for Node worker resolution.',
    )
  const workerSource = options.workerUrl
    ? t.variableDeclaration('const', [
        t.variableDeclarator(
          bindings.source,
          t.newExpression(t.identifier('URL'), [
            t.stringLiteral(workerSpecifier),
            t.memberExpression(
              t.metaProperty(t.identifier('import'), t.identifier('meta')),
              t.identifier('url'),
            ),
          ]),
        ),
      ])
    : t.importDeclaration(
        [t.importDefaultSpecifier(options.workerConstructor ? bindings.worker : bindings.source)],
        t.stringLiteral(workerSpecifier),
      )
  ast.program.body.unshift(workerSource, namedImport(helperImports))
  if (options.workerConstructor) {
    ast.program.body.splice(
      2,
      0,
      t.variableDeclaration('const', [
        t.variableDeclarator(
          bindings.source,
          t.arrowFunctionExpression([], t.newExpression(bindings.worker, [])),
        ),
      ]),
    )
  }
  if (options.hotReload) {
    const hot = t.memberExpression(
      t.metaProperty(t.identifier('import'), t.identifier('meta')),
      t.identifier('hot'),
    )
    ast.program.body.push(
      t.ifStatement(
        hot,
        t.expressionStatement(
          t.callExpression(t.memberExpression(t.cloneNode(hot), t.identifier('dispose')), [
            bindings.shutdown,
          ]),
        ),
      ),
    )
  }

  const generatorOptions = { sourceMaps: true, sourceFileName: filename }
  const host = generate(ast, generatorOptions, source)
  const generated = generate(worker, generatorOptions, source)
  if (!host.map || !generated.map) throw new Error('Babel did not generate Threadly source maps.')
  return { code: host.code, map: host.map, workerCode: generated.code, workerMap: generated.map }
}
