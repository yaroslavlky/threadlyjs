import { isEnvironmentOperation, type EnvironmentOperation } from './environment.js'
import { isEventOperation, type EventOperation } from './events.js'

export const setupKey = 'threadly.browser.setup@1'
export const forwardKey = 'threadly.browser.forward@1'
export const taskKey = 'threadly.browser.run@1'
export const requestType = 'threadly.browser.dom@1'
export const replyCapacity = 64 * 1024

// The host dispatches a closed set of operations. Never follow arbitrary property paths.
export type DomOperation =
  | { kind: 'get'; property: 'title' }
  | { kind: 'get'; property: 'documentElement' }
  | { kind: 'get'; property: 'scripts' }
  | { kind: 'call'; method: 'getAttribute'; id: number; name: string }
  | { kind: 'call'; method: 'querySelector'; selector: string }
  | { kind: 'get'; property: 'tagName' | 'textContent'; id: number }
  | { kind: 'set'; property: 'textContent'; id: number; value: string }

export type Operation = DomOperation | EnvironmentOperation | EventOperation
export type Value = string | number | number[] | null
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
    case 'getAttribute':
      return hasElementId(input) && 'name' in input && typeof input.name === 'string'
    default:
      return false
  }
}

export function isOperation(input: unknown): input is Operation {
  if (!input || typeof input !== 'object' || !('kind' in input)) return false

  switch (input.kind) {
    case 'event':
      return isEventOperation(input)
    case 'call':
      return isDomCall(input)
    case 'get':
      if (!('property' in input)) return false
      if (
        input.property === 'title' ||
        input.property === 'documentElement' ||
        input.property === 'scripts'
      ) {
        return true
      }

      return (
        hasElementId(input) && (input.property === 'tagName' || input.property === 'textContent')
      )
    case 'set':
      return (
        hasElementId(input) &&
        'property' in input &&
        input.property === 'textContent' &&
        'value' in input &&
        typeof input.value === 'string'
      )
    default:
      return isEnvironmentOperation(input)
  }
}
