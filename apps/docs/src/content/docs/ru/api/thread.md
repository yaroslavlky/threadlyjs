---
title: 'thread()'
---

Оберните функцию в `thread()`, чтобы она выполнялась в воркере. Результат получите через `await`. Для примера нужны [настройки из быстрого старта](../getting-started/quick-start.md).

```ts title="task.ts"
import { pool, shutdown, thread } from '@threadlyjs/core'

const offset = 1
const sum = thread((bytes: Uint8Array) => bytes.reduce((n, byte) => n + byte, offset))
const workers = pool({ size: 1 })
try {
  const bytes = Uint8Array.of(3, 5)
  console.log(await sum(bytes)) // 9
  console.log(await sum.run([bytes], { timeoutMs: 2000 })) // 9
  console.log(await workers.run(sum, [bytes], { transfer: [bytes.buffer] })) // 9
  console.log(bytes.byteLength) // 0
} finally {
  await Promise.all([workers.close(), shutdown()])
}
```

## Как это работает

Первый вызов `sum(bytes)` запускает пул по умолчанию. В `sum.run()` задаём ограничение по времени. В третьем вызове передаём буфер в отдельный [пул](pool.md), поэтому `bytes.byteLength` становится равен `0`. Независимые вызовы могут завершиться в любом порядке.

Threadly запоминает `offset` при создании `sum`, а `bytes` отправляет при каждом вызове. Меняющиеся значения передавайте [в аргументах](../guide/data.md).

С компилятором можно передать функцию прямо в `thread()` или [по имени из того же модуля](../guide/captures.md). Рекурсивные вызовы именованной функции выполняются в том же воркере. Без компилятора используйте [entry()](entry.md).

## Доступ к DOM в браузере

По умолчанию доступ к DOM закрыт. Установите `@threadlyjs/browser` той же версии, что и `@threadlyjs/core`. В Vite укажите `threadly({ dom: true, crossOriginIsolation: true })`. На рабочем сервере тоже [настройте заголовки изоляции](../integrations/vite.md).

```ts
import { thread } from '@threadlyjs/core'

const read = thread(() => [document.title, window.innerWidth])
console.log(await read())
console.log(await read.run([], { isolation: 'dedicated' }))
```

Компилятор распознаёт обращения к глобальным `document` и `window` в задаче и её вспомогательных функциях. Локальные переменные с такими именами работают как обычно. Разрешения общие для всех таких задач в сборке.

- `dom: true` разрешает читать свойства и искать элементы на странице. Возвращайте обычные данные, например заголовок и ширину окна. Ссылки на элементы оставляйте в воркере.
- `dom: { allowWrites: true }` разрешает также создавать элементы, менять стили и дерево DOM. У нового локального `div` можно задать `innerHTML` до вставки. Браузерный мост проверяет разметку и запрещает активное содержимое и запись HTML в живой DOM.
- `dom: { events: true }` открывает доступ к `requestAnimationFrame`, `MutationObserver`, `ResizeObserver` и `IntersectionObserver` через `window`. Дождитесь вызова обработчика до выхода из задачи. Для хранилищ и cookie нужны отдельные разрешения.

Threadly отзывает доступ и снимает подписки при очистке после вызова или [пакета вызовов](pool.md), в том числе при ошибке или отмене. Воркер из пула может сохранить таймеры, состояние модуля и копии данных.

Задайте `isolation: 'dedicated'`, чтобы получить новый воркер на один вызов или пакет в пределах размера пула. Общие данные и изменения страницы сохранятся после завершения воркера. Для классических скриптов и переадресации вызовов нужна [отдельная браузерная сессия](../integrations/browser.md).

## Ошибки и отмена

Вызов `thread(fn)` без преобразования синхронно выбрасывает `TypeError`. Исключения из воркера приходят как `Error` с исходным именем и сообщением. При отмене промис отклоняется с причиной из `signal.reason`, по дедлайну — с `DOMException` по имени `TimeoutError`. [Коды ошибок пула](pool.md) позволяют распознать переполнение очереди и потерю воркера. Для завершения работы пула по умолчанию вызовите [shutdown()](shutdown.md).

## Техническая справка

| API                        | Описание                                                             |
| -------------------------- | -------------------------------------------------------------------- |
| `task`                     | Функция с преобразованием при сборке или зарегистрированная ссылка.  |
| `task(...args)`            | Запускает задачу в пуле по умолчанию и возвращает промис результата. |
| `task.run(args, options?)` | Вызов с [параметрами пула](pool.md).                                 |
| `task.entry`               | Ссылка на источник воркера и ключ, доступная только для чтения.      |

## Типы TypeScript

```ts
type Callable = (...args: never[]) => unknown

interface Task<F extends Callable> {
  (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>>
  run(args: Parameters<F>, options?: RunOptions): Promise<Awaited<ReturnType<F>>>
  readonly entry: Entry<F>
}

function thread<F extends Callable>(task: Entry<F> | F): Task<F>
```
