---
title: 'shared()'
---

Используйте `shared()` для общих счётчиков и флагов. Когда воркер задаёт `state.ready = true`, другие воркеры могут увидеть изменение ещё до завершения задачи.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ count: 0, ready: false })
atomic.add(state, 'count', 1)
state.ready = true
```

## Как это работает

Передайте обычный объект с 1–1 024 собственными перечисляемыми полями данных типа Int32 или boolean. Значения можно менять, добавлять поля нельзя. Каждое чтение и запись атомарны. Для увеличения счётчика одной операцией используйте [atomic.add()](atomic.md).

Недопустимые поля и присваивания вызывают `TypeError`, а неверное число полей — `RangeError`. Если общая память недоступна, создание записи вызывает `Error`. Передавайте запись отдельным аргументом задачи или [захватывайте её](../guide/captures.md) с компилятором. Дополнительные типы полей есть в [fixed()](fixed.md), целые снимки — в [shared.json()](shared-json.md), уведомления — в [watch()](synchronization.md#watch).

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
