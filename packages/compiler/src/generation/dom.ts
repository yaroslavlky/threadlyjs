import * as t from '@babel/types'
import type { DomName } from '../analysis/dom.js'
import type { CompileOptions } from '../compile.js'
import type { Extraction } from '../extraction/extract.js'

type Options = CompileOptions['dom']

export function domPermissions(options: Options): NonNullable<Options> {
  if (options === undefined || options === false) return false
  if (options === true) return true
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Expected dom to be a boolean or a permissions object')
  }

  // Validate exactly the snapshot that will be emitted into the host bundle.
  const permissions = { ...options }
  for (const [key, value] of Object.entries(permissions)) {
    if (key === 'mode') {
      if (value !== 'proxy' && value !== 'facade') throw new TypeError('Invalid dom.mode')
    } else if (key === 'maxElements') {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 2 ** 31 - 1
      ) {
        throw new RangeError('Invalid dom.maxElements')
      }
    } else if (!['allowWrites', 'storage', 'cookies'].includes(key) || typeof value !== 'boolean') {
      throw new TypeError('Invalid DOM permission: ' + key)
    }
  }

  return permissions
}

// Pass an opener to bindTask. Binding a task must not acquire page access or retain nodes.
export function domOpener(create: t.Identifier, options: Options) {
  if (typeof options !== 'object') return t.cloneNode(create)

  return t.arrowFunctionExpression(
    [],
    t.callExpression(t.cloneNode(create), [t.valueToNode(options)]),
  )
}

export function domFactory(
  factory: t.ArrowFunctionExpression,
  names: ReadonlySet<DomName>,
  { domHandle, getDom }: Extraction['bindings'],
) {
  const view = t.callExpression(t.cloneNode(getDom), [t.cloneNode(domHandle)])
  const declarations: t.VariableDeclarator[] = []

  if (names.has('window')) {
    declarations.push(t.variableDeclarator(t.identifier('window'), view))
  }

  if (names.has('document')) {
    const owner = names.has('window') ? t.identifier('window') : view
    const document = t.memberExpression(owner, t.identifier('document'))
    declarations.push(t.variableDeclarator(t.identifier('document'), document))
  }

  // Bind outside the callback so default parameters, recursion and local shadows work unchanged.
  if (!t.isExpression(factory.body)) throw new TypeError('Expected an inline task factory')

  return t.arrowFunctionExpression(
    [...factory.params, t.cloneNode(domHandle)],
    t.blockStatement([
      t.variableDeclaration('const', declarations),
      t.returnStatement(factory.body),
    ]),
  )
}
