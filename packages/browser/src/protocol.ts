import { isEnvironmentOperation, type EnvironmentOperation } from './environment.js'
import { isEventOperation, type EventOperation } from './events.js'
import { isProxyOperation, type ProxyOperation, type ProxyResult } from './proxy/protocol.js'

export const setupKey = 'threadly.browser.setup@1'
export const forwardKey = 'threadly.browser.forward@1'
export const taskKey = 'threadly.browser.run@1'
export const requestType = 'threadly.browser.dom@1'
export const replyCapacity = 64 * 1024

// The default facade dispatches a closed set of operations.
const documentProperties = [
  'title',
  'URL',
  'readyState',
  'visibilityState',
  'documentElement',
  'head',
  'body',
  'scripts',
] as const

export type DomOperation =
  | { kind: 'get'; property: (typeof documentProperties)[number] }
  | { kind: 'call'; method: 'getAttribute'; id: number; name: string }
  | { kind: 'call'; method: 'getElementById'; elementId: string }
  | { kind: 'call'; method: 'querySelector'; selector: string }
  | { kind: 'get'; property: 'tagName' | 'textContent'; id: number }
  | { kind: 'set'; property: 'title'; value: string }
  | { kind: 'set'; property: 'textContent'; id: number; value: string }

export type Operation = DomOperation | EnvironmentOperation | EventOperation | ProxyOperation
export type Value = ProxyResult | number[]
export type SyncRequest = (operation: Operation) => Value

function hasElementId(input: object): input is { id: number } {
  return (
    'id' in input && typeof input.id === 'number' && input.id >= 0 && Number.isSafeInteger(input.id)
  )
}

function isDomCall(input: object): boolean {
  if (!('method' in input)) return false

  switch (input.method) {
    case 'querySelector':
      return 'selector' in input && typeof input.selector === 'string'
    case 'getElementById':
      return 'elementId' in input && typeof input.elementId === 'string'
    case 'getAttribute':
      return hasElementId(input) && 'name' in input && typeof input.name === 'string'
    default:
      return false
  }
}

export function isOperation(input: unknown): input is Operation {
  if (!input || typeof input !== 'object' || !('kind' in input)) return false

  switch (input.kind) {
    case 'proxy':
      return isProxyOperation(input)
    case 'event':
      return isEventOperation(input)
    case 'call':
      return isDomCall(input)
    case 'get':
      if (!('property' in input)) return false
      if (documentProperties.some((property) => property === input.property)) return true

      return (
        hasElementId(input) && (input.property === 'tagName' || input.property === 'textContent')
      )
    case 'set':
      if (!('property' in input) || !('value' in input) || typeof input.value !== 'string') {
        return false
      }

      return input.property === 'title' || (input.property === 'textContent' && hasElementId(input))
    default:
      return isEnvironmentOperation(input)
  }
}
