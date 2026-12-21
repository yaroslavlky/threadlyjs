import type { NodePath } from '@babel/traverse'
import type * as t from '@babel/types'
import { isExpressionWrapper, staticKey } from './bindings.js'

export type DomName = 'window' | 'document'
export type DomMode = 'proxy' | 'facade'

// Keep these lists in sync with TaskDom and DomDocument without importing the browser package.
export const taskMembers = {
  window: [
    'document',
    'location',
    'navigator',
    'screen',
    'performance',
    'innerWidth',
    'innerHeight',
    'devicePixelRatio',
    'localStorage',
    'sessionStorage',
    'Date',
    'Math',
    'isFinite',
    'isNaN',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
  ],
  document: [
    'cookie',
    'title',
    'URL',
    'location',
    'readyState',
    'visibilityState',
    'hidden',
    'head',
    'body',
    'documentElement',
    'scripts',
    'getElementById',
    'querySelector',
  ],
} as const

// Only diagnose direct, statically named accesses. Runtime permissions are enforced on the page.
export function checkDomAccess(
  path: NodePath,
  name: DomName,
  fail: (node: t.Node, reason: string) => never,
) {
  // Type assertions and non-null assertions disappear before the task runs.
  while (path.parentPath && isExpressionWrapper(path.parentPath)) {
    path = path.parentPath
  }

  const parent = path.parentPath
  if (!parent?.isMemberExpression() && !parent?.isOptionalMemberExpression()) return
  if (parent.node.object !== path.node) return

  const { property, computed } = parent.node
  const key = staticKey(property, computed)
  if (key === undefined) return

  if (!taskMembers[name].some((member) => member === key)) {
    fail(
      property,
      `Unsupported DOM member "${name}.${key}" in thread(). Use a supported page API or pass the value as an argument.`,
    )
  }

  if (name === 'window' && key === 'document') checkDomAccess(parent, 'document', fail)
}
