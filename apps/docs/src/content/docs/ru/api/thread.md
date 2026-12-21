---
title: 'thread()'
---

Запускает зарегистрированную функцию в пуле по умолчанию. С компилятором можно передать функцию прямо в вызов. Компилятор создаст модуль воркера и зарегистрирует обработчик. Используйте [настройки из быстрого старта](../../getting-started/quick-start/).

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

`task` принимает извлекаемое при сборке выражение функции или типизированную [ссылку на обработчик](../entry/). Возвращённая функция принимает те же аргументы и возвращает промис результата. Первый вызов лениво создаёт пул. Задачи могут завершаться в другом порядке.

Аргументы передаются при каждом вызове. Компилятор сохраняет снимок обычных захватов при привязке функции. Передавайте изменяемые значения аргументами. Ограничения на значения и общие дескрипторы описаны в [руководстве по данным](../../guide/data/).

Именованная рекурсивная функция может вызвать себя в том же воркере. Отправка отдельной задачи на каждом шаге рекурсии компилятором не поддерживается.

## Доступ к DOM в браузере

Установите `@threadlyjs/browser` той же версии, что и `@threadlyjs/core`. Включите `dom: true` в браузерной сборке. Для Vite используйте `threadly({ dom: true, crossOriginIsolation: true })`. На сервере также настройте [изоляцию страницы](../../integrations/vite/).

```ts
import { thread } from '@threadlyjs/core'

const read = thread(() => [document.title, window.innerWidth])
console.log(await read())
```

Компилятор распознаёт обращения к глобальным `document` и `window` внутри функции, переданной в `thread`. Локальные имена сохраняют своё значение. Доступ действует до завершения вызова или всего пакета `pool.batch`, в том числе при отмене и ошибке. Возвращайте данные, а не ссылки на элементы.

По умолчанию доступ к DOM отключён. При `dom: true` по умолчанию используется Proxy. Он читает актуальные свойства и поддерживает запросы вроде `document.querySelectorAll`. Чтобы создавать элементы, менять стили и структуру страницы, задайте `dom: { allowWrites: true }`. Для ограниченного API с проверкой имён при сборке выберите `dom: { mode: 'facade' }`. Разрешения на хранилища и cookies включаются отдельно. Настройки действуют на все такие задачи в сборке. Подробнее в [описании пакета](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser).

## Ошибки и отмена

Вызов `thread(fn)` без преобразования синхронно выбрасывает `TypeError`. Исключения из воркера приходят как `Error` с исходным именем и сообщением. При отмене промис отклоняется с причиной из `signal.reason`, по дедлайну — с `DOMException` по имени `TimeoutError`. [Коды ошибок пула](../pool/) позволяют распознать переполнение очереди и потерю воркера. Для завершения работы пула по умолчанию вызовите [shutdown()](../shutdown/).

## Техническая справка

| API                        | Описание                                                             |
| -------------------------- | -------------------------------------------------------------------- |
| `task`                     | Функция с преобразованием при сборке или зарегистрированная ссылка.  |
| `task(...args)`            | Запускает задачу в пуле по умолчанию и возвращает промис результата. |
| `task.run(args, options?)` | Тот же пул с необязательными signal, timeoutMs и transfer.           |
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
