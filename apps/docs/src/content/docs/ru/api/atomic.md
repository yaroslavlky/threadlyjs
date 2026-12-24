---
title: atomic
description: Как атомарно изменить одно числовое поле и получить прежнее значение.
---

Если несколько воркеров увеличивают общий счётчик, используйте `atomic.add()`. При `state.counter++` два воркера могут прочитать одно значение и потерять одно из прибавлений. Каждая атомарная операция возвращает **прежнее** значение.

```ts
import { atomic, fixed } from '@threadlyjs/core'

const state = fixed({ counter: 'i32' })
atomic.add(state, 'counter', 1) // вернёт 0
atomic.sub(state, 'counter', 1) // вернёт 1
atomic.exchange(state, 'counter', 100) // вернёт 0
atomic.compareExchange(state, 'counter', 100, 200) // вернёт 100
```

## Ограничения

В комментариях показан результат для одного воркера. Поле `i32` в [fixed()](fixed.md) использует нативные атомарные операции. Операнды должны помещаться в знаковое 32-битное целое. При переполнении после 2 147 483 647 идёт −2 147 483 648. Недопустимое поле или операнд вызовет `TypeError`.

В [shared()](shared.md) действуют правила арифметики JavaScript. При сравнении через `Object.is` число `-0` отличается от `0`, а `NaN` равно самому себе. Операция захватывает блокировку графа и может вызвать `BusyError`, если он занят. Для нескольких полей используйте `shared.transaction()`.

## Техническая справка

| Операция                                   | Действие                                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `add(state, key, n)`                       | Прибавляет n.                                                                                               |
| `sub(state, key, n)`                       | Вычитает n.                                                                                                 |
| `exchange(state, key, n)`                  | Записывает n.                                                                                               |
| `compareExchange(state, key, expected, n)` | Записывает n при совпадении прежнего значения с expected. В графах сравнение выполняется через `Object.is`. |

## Типы TypeScript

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
