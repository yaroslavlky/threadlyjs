---
title: 'fixed()'
---

**Экспериментальный API.** Создаёт общую запись с неизменяемой раскладкой и нулевыми начальными значениями.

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

Поддерживаются `bool`, `i32`, `i64` (bigint), `f32`, `f64` и ограниченный по размеру текст UTF-8. Записи можно вкладывать. Массивы имеют `length` и `get(index)` с отсчётом от нуля. Массивы скалярных значений также имеют `set(index, value)`. Вложенные представления сохраняют идентичность.

Недопустимые узлы схемы и значения вызывают `TypeError`. Выход за границы массива или превышение лимита схемы либо текста может вызвать `RangeError`. Конкурирующая запись текста может вызвать `Error`. Гибель воркера с блокировкой записи может сделать поле недоступным для новых записей. Числовые чтения и записи атомарны по отдельности. Для согласованных изменений нескольких полей используйте [mutex](../synchronization/#mutex).

```ts title="fixed.mts"
import { fixed } from '@threadlyjs/core'

const record = fixed({
  label: { kind: 'utf8', bytes: 32 },
  samples: { kind: 'array', element: 'f32', length: 4 },
})
record.label = 'sample'
record.samples.set(0, 0.25)
```
