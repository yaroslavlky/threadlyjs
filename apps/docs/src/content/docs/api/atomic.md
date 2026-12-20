---
title: atomic
description: Update one shared Int32 field with add, sub or exchange and read the old value.
---

Update a shared integer and retrieve its old value.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ counter: 0 })
atomic.add(state, 'counter', 1) // returns 0
atomic.sub(state, 'counter', 1) // returns 1
atomic.exchange(state, 'counter', 100) // returns 0
```

## Constraints

These return values assume no competing writers. These operations accept signed Int32 operands and wrap arithmetic results at the 32-bit boundary. Boolean keys and ordinary objects are invalid. An exchange stores the supplied value regardless of the previous value.

An invalid record, field or operand throws `TypeError`. Each operation covers one field. An update of several fields needs [another synchronization mechanism](../../architecture/memory-model/).

## API details

| API                       | Contract                                                     |
| ------------------------- | ------------------------------------------------------------ |
| `state, key`              | Shared record and name of an Int32 field.                    |
| `add(state, key, n)`      | Add a signed 32-bit integer. Return the previous value.      |
| `sub(state, key, n)`      | Subtract a signed 32-bit integer. Return the previous value. |
| `exchange(state, key, n)` | Store n and return the previous value in one operation.      |

## TypeScript

```ts
type FieldName<K> = K extends string | number ? `${K}` : never
type NumericKey<T> = {
  [K in keyof T]: T[K] extends number ? FieldName<K> : never
}[keyof T]

const atomic: {
  add<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
  sub<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
  exchange<T extends SharedBrand>(state: T, key: NumericKey<NoInfer<T>>, value: number): number
}
```
