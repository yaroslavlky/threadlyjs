export const windowId = 0
export const documentId = 1
export const argumentBudget = 4096
export const depthLimit = 32

export const domInterfaces = ['Node', 'Element', 'HTMLElement', 'HTMLImageElement', 'Document']

export type Rect = [x: number, y: number, width: number, height: number]

type Primitive = string | number | boolean | null
type Reference = { kind: 'ref'; id: number }

// Requests use structured clone. Wrap dictionaries so user keys cannot impersonate references.
export type Argument =
  | Primitive
  | undefined
  | Reference
  | Argument[]
  | { kind: 'record'; fields: Record<string, Argument> }

// Replies travel in JSON. Distinguish absent values and methods from live object references.
export type ProxyResult =
  | Primitive
  | { kind: 'undefined' | 'method' }
  | { kind: 'number'; value: string }
  | { kind: 'detached'; tag: string; text: string }
  | { kind: 'materialized'; ids: number[] }
  | { kind: 'rect'; rect: Rect }
  | { kind: 'rects'; rects: Rect[] }
  | { kind: 'keys'; keys: string[] }
  | (Reference & { iterable: boolean; eventTarget: boolean })

export type ProxyOperation = { kind: 'proxy'; id: number } & (
  | { action: 'keys' }
  | { action: 'materialize'; nodes: unknown[] }
  | { action: 'instance'; key: string }
  | { action: 'release'; ids: readonly number[] }
  | { action: 'get'; key: string }
  | { action: 'has'; key: string }
  | { action: 'own'; key: string }
  | { action: 'delete'; key: string }
  | { action: 'set'; key: string; value: Argument }
  | { action: 'call'; key: string; args: Argument[] }
)

export function plain(value: object) {
  const prototype = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0
}

export function isProxyOperation(input: object): input is ProxyOperation {
  if (!('kind' in input) || input.kind !== 'proxy') return false
  if (!('id' in input) || !validId(input.id) || !('action' in input)) return false
  if (input.action === 'keys') return true
  if (input.action === 'materialize') {
    return (
      input.id === documentId &&
      'nodes' in input &&
      Array.isArray(input.nodes) &&
      input.nodes.length <= argumentBudget
    )
  }
  if (input.action === 'release') {
    return (
      input.id === windowId &&
      'ids' in input &&
      Array.isArray(input.ids) &&
      input.ids.length <= argumentBudget &&
      input.ids.every((id) => validId(id) && id > documentId)
    )
  }

  if (!('key' in input) || typeof input.key !== 'string') return false

  let remaining = argumentBudget

  function valid(value: unknown, depth = 0): boolean {
    if (--remaining < 0 || depth > depthLimit) return false
    if (value === null || value === undefined) return true
    if (typeof value !== 'object') return ['string', 'number', 'boolean'].includes(typeof value)

    if (Array.isArray(value)) {
      return value.length <= remaining && value.every((item) => valid(item, depth + 1))
    }

    if (!plain(value) || !('kind' in value)) return false
    if (value.kind === 'ref') return 'id' in value && validId(value.id)
    if (value.kind !== 'record' || !('fields' in value)) return false

    const { fields } = value
    if (!fields || typeof fields !== 'object' || !plain(fields)) return false

    return Object.values(fields).every((item) => valid(item, depth + 1))
  }

  switch (input.action) {
    case 'instance':
      return domInterfaces.includes(input.key)
    case 'get':
    case 'has':
    case 'own':
    case 'delete':
      return true
    case 'set':
      return 'value' in input && valid(input.value)
    case 'call':
      return 'args' in input && Array.isArray(input.args) && valid(input.args)
    default:
      return false
  }
}
