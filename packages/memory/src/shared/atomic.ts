import { fixedSlot } from '../fixed/accessors.js'
import type { FixedBrand } from '../fixed/schema.js'
import { views } from '../graph/session.js'
import type { SharedHandle } from '../graph/types.js'
import { isInt32, markChanged } from '../layout.js'

type FieldName<K> = K extends string | number ? `${K}` : never

type NumericTarget = FixedBrand | SharedHandle
type NumericKey<T> =
  T extends FixedBrand<infer K>
    ? FieldName<K>
    : {
        [K in keyof T]: T[K] extends number ? FieldName<K> : never
      }[keyof T]

/**
 * Atomic read-modify-write operations on shared numbers and fixed i32 fields.
 * Each operation returns the previous value. Fixed i32 fields wrap at 32 bits. Graph fields use JavaScript Number arithmetic under the graph gate.
 *
 * @example
 * ```ts
 * const state = shared({ count: 0 })
 * const previous = atomic.add(state, 'count', 5) // 0
 * ```
 */
export const atomic = {
  /** Add a number and return the value before the addition. */
  add<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('add', state, key, value)
  },
  /** Subtract a number and return the value before the subtraction. */
  sub<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('sub', state, key, value)
  },
  /** Replace the field atomically and return its previous value. */
  exchange<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number {
    return update('exchange', state, key, value)
  },
  /** Replace the value when it matches expected, returning the previous value. Graphs compare with Object.is. */
  compareExchange<T extends NumericTarget>(
    state: T,
    key: NumericKey<NoInfer<T>>,
    expected: number,
    value: number,
  ): number {
    return update('compareExchange', state, key, value, expected)
  },
}

function update(
  operation: 'add' | 'sub' | 'exchange' | 'compareExchange',
  state: NumericTarget,
  key: string,
  value: number,
  expected?: number,
): number {
  if (typeof key !== 'string') throw new TypeError('Expected a shared field name')
  const view = views.get(state)
  if (view) {
    if (
      typeof value !== 'number' ||
      (operation === 'compareExchange' && typeof expected !== 'number')
    ) {
      throw new TypeError('Expected a numeric operand')
    }
    return view.context.numeric(() => {
      const previous: unknown = Reflect.get(state, key)
      if (typeof previous !== 'number') throw new TypeError('Expected a shared number')
      if (operation === 'compareExchange' && !Object.is(previous, expected)) return previous
      let next = value
      if (operation === 'add') next = previous + value
      if (operation === 'sub') next = previous - value
      if (!Reflect.set(state, key, next)) throw new TypeError('Expected a writable shared number')
      return previous
    })
  }

  const fixed = fixedSlot(state, key)
  if (!fixed) throw new TypeError('Expected a shared number or fixed Int32 field')
  const { words, index } = fixed
  if (!isInt32(value) || (operation === 'compareExchange' && !isInt32(expected))) {
    throw new TypeError('Expected a signed Int32 operand')
  }
  const previous =
    operation === 'compareExchange'
      ? Atomics.compareExchange(words, index, expected!, value)
      : Atomics[operation](words, index, value)
  if (operation !== 'compareExchange' || previous === expected) {
    markChanged(words)
  }
  return previous
}
