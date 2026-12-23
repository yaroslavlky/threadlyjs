---
title: 'fixed()'
---

**Экспериментальный API.** Используйте `fixed()`, если заранее знаете структуру и предельный размер общих данных. Здесь для метки отведено 32 байта в UTF-8, для измерений — четыре числа `f32`. Изначально метка пуста, а значения равны нулю. Изменить размер нельзя.

```ts title="fixed.mts"
import { fixed } from '@threadlyjs/core'

const record = fixed({
  label: { kind: 'utf8', bytes: 32 },
  samples: { kind: 'array', element: 'f32', length: 4 },
})
record.label = 'sample'
record.samples.set(0, 0.25)
```

## Как это работает

Поддерживаются `bool`, `i32`, `i64` (bigint), `f32`, `f64` и ограниченный по размеру текст UTF-8. Записи можно вкладывать. Массивы имеют `length` и `get(index)` с отсчётом от нуля. Массивы скалярных значений также имеют `set(index, value)`. Вложенные представления сохраняют идентичность.

Недопустимые узлы схемы и значения вызывают `TypeError`. Выход за границы массива или превышение лимита схемы либо текста может вызвать `RangeError`. Конкурирующая запись текста может вызвать `Error`. Гибель воркера с блокировкой записи может сделать поле недоступным для новых записей. Числовые чтения и записи атомарны по отдельности. Для согласованных изменений нескольких полей используйте [mutex](synchronization.md#mutex).

## Техническая справка

| API              | Описание                                                                       |
| ---------------- | ------------------------------------------------------------------------------ |
| `schema`         | Вложенная схема полей, массивов и записей. Задаётся при выделении памяти.      |
| `bool, i32, i64` | Логическое значение, целое число, целое bigint.                                |
| `f32, f64`       | Число одинарной или двойной точности.                                          |
| `utf8.bytes`     | Предел в байтах UTF-8.                                                         |
| `array.length`   | Фиксированное число элементов. Нумерация с нуля.                               |
| `Fixed<S>`       | Общее представление с нулевыми значениями. У массивов скаляров есть get и set. |

## Типы TypeScript

```ts
type ScalarSchema =
  'bool' | 'i32' | 'i64' | 'f32' | 'f64' | { readonly kind: 'utf8'; readonly bytes: number }

type ArraySchema = {
  readonly kind: 'array'
  readonly length: number
  readonly element: FixedSchema | ScalarSchema | ArraySchema
}

type FixedSchema = { readonly [name: string]: FixedSchema | ScalarSchema | ArraySchema }

function fixed<const S extends FixedSchema>(schema: S): Fixed<S>
```
