---
title: atomic
description: Update one numeric field atomically and read its previous value.
---

Use `atomic.add()` when several workers increment the same counter. With `state.counter++`, two workers can read the same value and lose an increment. Each atomic operation returns the **previous** value.

```ts
import { atomic, fixed } from '@threadlyjs/core'

const state = fixed({ counter: 'i32' })
atomic.add(state, 'counter', 1) // returns 0
atomic.sub(state, 'counter', 1) // returns 1
atomic.exchange(state, 'counter', 100) // returns 0
atomic.compareExchange(state, 'counter', 100, 200) // returns 100
```

## Constraints

The comments assume one writer. A [fixed()](fixed.md) field of type `i32` uses native atomics. Operands must fit in a signed 32-bit integer and arithmetic wraps on overflow. An invalid target or operand throws `TypeError`.

A [shared()](shared.md) field uses JavaScript number arithmetic under the graph lock. The comparison uses `Object.is`, so `NaN` matches itself and `-0` differs from `0`. A competing operation can cause `BusyError`. For several fields, use `shared.transaction()`.

## API details

| Operation                                  | Effect                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------- |
| `add(state, key, n)`                       | Add n.                                                                                |
| `sub(state, key, n)`                       | Subtract n.                                                                           |
| `exchange(state, key, n)`                  | Store n.                                                                              |
| `compareExchange(state, key, expected, n)` | Store n only if the previous value matches expected. Graphs compare with `Object.is`. |

## TypeScript

```ts
type FieldName<K> = K extends string | number ? `${K}` : never
type NumericTarget = FixedBrand | SharedHandle
type NumericKey<T> =
  T extends FixedBrand<infer K>
    ? FieldName<K>
    : {
        [K in keyof T]: T[K] extends number ? FieldName<K> : never
      }[keyof T]

const atomic: {
  add<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
  sub<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
  exchange<T extends NumericTarget>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
  compareExchange<T extends NumericTarget>(
    state: T,
    key: NumericKey<NoInfer<T>>,
    expected: number,
    value: number,
  ): number
}
```
