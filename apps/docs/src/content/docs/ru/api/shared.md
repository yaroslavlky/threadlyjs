---
title: 'shared()'
---

Создаёт запись из 1–1 024 полей Int32 или boolean в общей памяти.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ count: 0, ready: false })
atomic.add(state, 'count', 1)
state.ready = true
```

## Как это работает

`initial` принимает обычный объект с собственными перечисляемыми свойствами данных. `Shared<T>` возвращает нерасширяемый объект с доступными для чтения и записи полями. Каждое чтение и запись атомарны по отдельности. Для атомарного инкремента используйте [atomic.add()](../atomic/).

Недопустимые поля и присваивания вызывают `TypeError`, а неверное число полей — `RangeError`. Если общая память недоступна, создание записи вызывает `Error`. Передавайте запись отдельным аргументом задачи или [захватывайте её](../../guide/captures/) с компилятором. Дополнительные типы полей есть в [fixed()](../fixed/), целые снимки — в [shared.json()](../shared-json/), уведомления — в [watch()](../synchronization/#watch).

## Техническая справка

| API         | Описание                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------- |
| `initial`   | Обычный объект с 1–1024 полями. Набор имён фиксирован.                                   |
| `number`    | Целое со знаком от −2³¹ до 2³¹ − 1.                                                      |
| `boolean`   | Хранит true или false.                                                                   |
| `Shared<T>` | Представление одних и тех же байтов в разных воркерах. Передавайте отдельным аргументом. |

## Типы TypeScript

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
