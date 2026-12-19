import { isInt32, markChanged } from '../layout.js'
import { observedIndex } from './descriptor.js'
import { records, type FieldName, type SharedBrand } from './shared.js'

type NumericKey<T> = {
  [K in keyof T]: T[K] extends number ? FieldName<K> : never
}[keyof T]

/**
 * Atomic read-modify-write operations on signed Int32 fields of a shared record.
 * Each operation returns the previous value. Arithmetic wraps at 32 bits.
 *
 * @example
 * ```ts
 * const state = shared({ count: 0 })
 * const previous = atomic.add(state, 'count', 5) // 0
 * ```
 */
export const atomic = {
  /** Add a signed Int32 and return the value before the addition. */
  add<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('add', state, key, value)
  },
  /** Subtract a signed Int32 and return the value before the subtraction. */
  sub<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('sub', state, key, value)
  },
  /** Replace the field atomically and return its previous value. */
  exchange<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('exchange', state, key, value)
  },
}

function update<T extends SharedBrand>(
  operation: 'add' | 'sub' | 'exchange',
  state: T,
  key: NumericKey<NoInfer<T>>,
  value: number,
): number {
  const record = records.get(state)
  if (!record) throw new TypeError('Expected a branded shared record')
  const field = typeof key === 'string' ? record.fields.get(key) : undefined
  if (field?.tag !== 'i32') throw new TypeError('Expected an Int32 shared field')
  if (!isInt32(value)) throw new TypeError('Expected a signed Int32 operand')

  const previous = Atomics[operation](record.words, field.index, value)
  markChanged(record.words, observedIndex)
  return previous
}
