---
title: Перенос функции в воркер
description: Используйте локальные функции, передавайте меняющиеся данные и исправляйте ошибки захвата.
---

Подключите [плагин сборки](../getting-started/quick-start.md) и импортируйте `thread` по имени из `@threadlyjs/core`. Если функция читает значение из внешней области видимости, она **захватывает** его. Переменные, которые меняются между вызовами, передавайте как аргументы.

## Одна функция на хосте и в воркере

Здесь хост и воркер вызывают одну и ту же функцию `sum`. Измените `step` и запустите пример снова. Оба результата изменятся одинаково.

```ts
import { shutdown, thread } from '@threadlyjs/core'

const step = 2
const term = (n: number) => n * step
function sum(n: number) {
  return term(n) + term(n + 1)
}

const calculate = thread(sum)
try {
  console.log(sum(2), await calculate(2)) // 10 10
} finally {
  await shutdown()
}
```

Компилятор прослеживает вызов от `sum` к `term` и сохраняет значение `step` в момент вызова `thread(sum)`. Объявите вспомогательные функции и их псевдонимы через `const` до создания задачи. Функции, объявленные через `function`, могут идти ниже.

Для функции из другого модуля используйте `thread(x => imported(x))`. Модуль загружается отдельно в каждом воркере. Оставьте настройку страницы и другой код, рассчитанный на хост, за пределами этого модуля.

Если захватить `const state = shared(...)`, каждый вызов получит доступ к [общему графу](../api/shared.md). Для связанных изменений используйте `shared.transaction(state, edit)`. Закрывайте граф после завершения всех вызовов.

## Исправление захвата изменяемой переменной

Воркер не видит, как позже изменится локальная переменная `let`. Компилятор укажет на захват, даже если он произошёл во вспомогательной функции.

```ts title="unsupported.ts"
import { thread } from '@threadlyjs/core'

let limit = 10
const allow = thread((value: number) => value < limit)
// ThreadlyCompileError: Cannot capture "limit" ...
```

Передавайте текущее ограничение при каждом вызове.

```ts title="supported.ts"
import { shutdown, thread } from '@threadlyjs/core'

const allow = thread((value: number, limit: number) => value < limit)
try {
  console.log(await allow(7, 10)) // true
} finally {
  await shutdown()
}
```

## Другие ошибки захвата

| Сообщение                            | Что изменить                                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `Cannot capture` для объекта `const` | Передайте объект аргументом, если компилятор не может доказать, что объект остаётся локальным и неизменным.    |
| `Cannot capture lexical this`        | Передайте нужные поля отдельно.                                                                                |
| `Unknown worker binding "document"`  | Передайте значение со страницы или [включите доступ к DOM](../integrations/browser.md).                        |
| `Dynamic imports are unsupported`    | Используйте статический импорт или [зарегистрируйте модуль воркера](../getting-started/registered-workers.md). |
| `not atomic` для `state.count++`     | Для общего счётчика используйте [`atomic.add(state, 'count', 1)`](../api/atomic.md).                           |
