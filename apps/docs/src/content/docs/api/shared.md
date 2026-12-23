---
title: 'shared()'
---

Share counters and flags between workers. Every worker sees the same fields, so `state.ready = true` becomes visible without waiting for a task result.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ count: 0, ready: false })
atomic.add(state, 'count', 1)
state.ready = true
```

## How it works

Start with a plain object containing 1–1,024 own enumerable data properties (signed Int32 or boolean). You can change values but cannot add fields. Each read or write is atomic. To increment a counter in one operation, use [atomic.add()](atomic.md).

Invalid fields or assignments throw `TypeError`, and an invalid field count throws `RangeError`. Missing browser isolation or shared memory support raises `Error` on allocation. Pass the record directly as a task argument, or [capture it](../guide/captures.md) with the compiler. See [fixed()](fixed.md) for more scalar types, [shared.json()](shared-json.md) for whole snapshots and [watch()](synchronization.md#watch) for notifications.

## API details

| API         | Contract                                                               |
| ----------- | ---------------------------------------------------------------------- |
| `initial`   | Plain record with 1–1,024 fields. Names are fixed.                     |
| `number`    | Signed integer from −2³¹ to 2³¹ − 1.                                   |
| `boolean`   | Stores true or false.                                                  |
| `Shared<T>` | Live view of the same bytes across workers. Pass as a direct argument. |

## TypeScript

```ts
type ReservedName = '__proto__' | 'constructor' | 'prototype'
type FieldName<K> = K extends string | number ? `${K}` : never
type InitialValue<V> = [V] extends [number] ? number : [V] extends [boolean] ? boolean : never
type InitialFields<T> = {
  [K in keyof T]-?: K extends string | number
    ? FieldName<K> extends ReservedName
      ? never
      : InitialValue<T[K]>
    : never
}

function shared<const T extends object>(initial: T & InitialFields<T>): Shared<T>
```
