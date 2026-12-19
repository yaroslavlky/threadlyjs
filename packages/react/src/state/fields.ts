export type Field = string | number | boolean | null
export type Fields = Record<string, Field>
export type CaptureKind = 'copy' | 'shared' | 'message'

export interface MessageState {
  channel: string
  fields: Fields
}

export function isField(value: unknown): value is Field {
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  return value === null || typeof value === 'boolean' || typeof value === 'string'
}

export function copyFields(initial: Fields): Fields {
  if (
    !initial ||
    typeof initial !== 'object' ||
    (Object.getPrototypeOf(initial) !== Object.prototype && Object.getPrototypeOf(initial) !== null)
  ) {
    throw new TypeError('Expected a record of JSON scalar fields')
  }

  const fields: Fields = Object.create(null)
  for (const key of Reflect.ownKeys(initial)) {
    const field = Object.getOwnPropertyDescriptor(initial, key)
    if (
      typeof key !== 'string' ||
      !field?.enumerable ||
      !('value' in field) ||
      !isField(field.value)
    ) {
      throw new TypeError('Expected a record of JSON scalar fields')
    }
    fields[key] = field.value
  }

  return fields
}
