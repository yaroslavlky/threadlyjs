export const taskKey = 'threadly.browser.run@1'
export const requestType = 'threadly.browser.dom@1'

// The host dispatches a closed set of operations. Never follow arbitrary property paths.
export type Operation =
  | { kind: 'get'; property: 'title' }
  | { kind: 'call'; method: 'querySelector'; selector: string }
  | { kind: 'get'; property: 'tagName' | 'textContent'; id: number }
  | { kind: 'set'; property: 'textContent'; id: number; value: string }

export type Value = string | number | null
export type SyncRequest = (operation: Operation) => Value

export function isOperation(input: unknown): input is Operation {
  if (!input || typeof input !== 'object' || !('kind' in input)) return false

  if (input.kind === 'call') {
    return (
      'method' in input &&
      input.method === 'querySelector' &&
      'selector' in input &&
      typeof input.selector === 'string'
    )
  }

  if (!('property' in input)) return false
  if (input.kind === 'get' && input.property === 'title') return true

  if (
    !('id' in input) ||
    typeof input.id !== 'number' ||
    input.id < 0 ||
    !Number.isSafeInteger(input.id)
  ) {
    return false
  }

  if (input.kind === 'get') return input.property === 'tagName' || input.property === 'textContent'

  return (
    input.kind === 'set' &&
    input.property === 'textContent' &&
    'value' in input &&
    typeof input.value === 'string'
  )
}
