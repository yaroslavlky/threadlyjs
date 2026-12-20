---
title: 'shared()'
---

Allocate a fixed record with 1–1,024 signed Int32 or boolean properties on shared storage.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ count: 0, ready: false })
atomic.add(state, 'count', 1)
state.ready = true
```

## How it works

`initial` is a plain record of own enumerable data properties. `Shared<T>` is a non-extensible view whose fields can be read and written in any participating worker. Each load or store is atomic. An increment uses two operations unless it goes through [atomic.add()](../atomic/).

Invalid fields or assignments throw `TypeError`, and an invalid field count throws `RangeError`. Missing browser isolation or shared memory support raises `Error` on allocation. Pass the record directly as a task argument, or [capture it](../../guide/captures/) with the compiler. See [fixed()](../fixed/) for more scalar types, [shared.json()](../shared-json/) for whole snapshots and [watch()](../synchronization/#watch) for notifications.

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
