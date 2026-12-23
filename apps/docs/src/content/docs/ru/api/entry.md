---
title: 'entry()'
---

С помощью `entry()` можно обратиться к собственному воркеру. Сохраните [пример с `register()`](register.md) в `worker.mjs` рядом с этим файлом. В обоих файлах нужен один ключ `add@1`.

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

`entry()` создаёт неизменяемую ссылку с полями `source` и `key`. Воркер при этом не запускается. TypeScript полагается на указанную вами сигнатуру и не сверяет её с реализацией воркера.

- В Node.js передайте URL модуля.
- В браузере передайте URL или фабрику `Worker` без аргументов. Сохраняйте ссылку на фабрику, чтобы пул мог повторно использовать воркеры.
- Укажите непустой ключ, который точно совпадает с ключом задачи или актора в реестре.

Неверные аргументы вызывают `TypeError`. При отсутствующем ключе промис вызова отклоняется с `ThreadlyError: Unknown task: <key>`. Меняйте версию ключа вместе с контрактом. См. [пример без компилятора](../getting-started/registered-workers.md).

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
