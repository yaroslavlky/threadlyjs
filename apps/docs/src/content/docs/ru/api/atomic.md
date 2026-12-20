---
title: atomic
description: Как изменить общее поле Int32 с помощью add, sub и exchange и получить старое значение.
---

Измените общее целочисленное поле и получите его предыдущее значение.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ counter: 0 })
atomic.add(state, 'counter', 1) // вернёт 0
atomic.sub(state, 'counter', 1) // вернёт 1
atomic.exchange(state, 'counter', 100) // вернёт 0
```

## Ограничения

Результаты в примере предполагают, что никто другой не меняет счётчик. Операции принимают знаковые 32-битные целые числа. При переполнении результат переходит через границу диапазона Int32. Логические поля и обычные объекты не подходят. `exchange` записывает переданное число независимо от предыдущего значения.

Недопустимая запись, поле или операнд вызывают `TypeError`. Каждая операция касается одного поля. Для нескольких связанных полей нужен [отдельный механизм синхронизации](../../architecture/memory-model/).

## Техническая справка

| API                       | Описание                                                     |
| ------------------------- | ------------------------------------------------------------ |
| `state, key`              | Общая запись и имя поля Int32.                               |
| `add(state, key, n)`      | Прибавляет целое Int32 и возвращает прежнее значение.        |
| `sub(state, key, n)`      | Вычитает целое Int32 и возвращает прежнее значение.          |
| `exchange(state, key, n)` | Записывает n и возвращает прежнее значение за одну операцию. |

## Типы TypeScript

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
