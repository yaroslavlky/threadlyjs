---
title: 'entry()'
---

Создаёт ссылку на [зарегистрированную задачу или актор](../register/). Сохраните [обработчик](../register/) в файле `worker.mjs` рядом с этим файлом.

```ts title="entry.mts"
import { entry, thread, shutdown } from '@threadlyjs/core'

const add = entry<(a: number, b: number) => number>(
  new URL('./worker.mjs', import.meta.url),
  'add@1',
)
try {
  console.log(await thread(add)(3, 5)) // 8
} finally {
  await shutdown()
}
```

## Как это работает

В Node.js передайте URL модуля, в браузере также подходит фабрика Worker без аргументов. Используйте один экземпляр фабрики, чтобы пул мог переиспользовать воркеры. Непустой строковый `key` должен совпадать с ключом реестра. Результат представляет собой замороженный `Entry<F>` с полями `source` и `key`. Параметр типа задаёт сигнатуру обработчика или конструктора для TypeScript. Создание ссылки не запускает воркер и не проверяет совпадение типов с реализацией.

Неверные аргументы вызывают `TypeError`. При отсутствующем ключе промис вызова отклоняется с `ThreadlyError: Unknown task: <key>`. Меняйте версию ключа вместе с контрактом. См. [пример без компилятора](../../getting-started/registered-workers/).

## Техническая справка

| API        | Описание                                                                    |
| ---------- | --------------------------------------------------------------------------- |
| `source`   | URL модуля или постоянная фабрика воркера в браузере.                       |
| `key`      | Непустое имя, точно совпадающее с ключом реестра.                           |
| `Entry<F>` | Неизменяемые источник и ключ. Тип F описывает сигнатуру при проверке типов. |

## Типы TypeScript

```ts
type Callable = (...args: never[]) => unknown
type Constructor = new (...args: never[]) => object

function entry<F extends Callable | Constructor>(source: WorkerSource, key: string): Entry<F>
```
