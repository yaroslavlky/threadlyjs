---
title: atomic
description: Как изменить общее поле Int32 с помощью add, sub и exchange и получить старое значение.
---

Если несколько воркеров увеличивают общий счётчик, используйте `atomic.add()`. При `state.counter++` два воркера могут прочитать одно значение и потерять одно из прибавлений. Каждая атомарная операция возвращает **прежнее** значение.

```ts
import { atomic, shared } from '@threadlyjs/core'

const state = shared({ counter: 0 })
atomic.add(state, 'counter', 1) // вернёт 0
atomic.sub(state, 'counter', 1) // вернёт 1
atomic.exchange(state, 'counter', 100) // вернёт 0
```

## Ограничения

Значения в комментариях верны, если больше никто не меняет счётчик. При переполнении результат остаётся в пределах знакового 32-битного числа. `exchange` безусловно записывает новое значение. Поле общей записи и операнд должны иметь тип Int32.

Недопустимая запись, поле или операнд вызывают `TypeError`. Каждая операция касается одного поля. Для нескольких связанных полей нужен [отдельный механизм синхронизации](../architecture/memory-model.md).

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
