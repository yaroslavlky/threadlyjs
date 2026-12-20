---
title: 'thread()'
---

Запускает зарегистрированную функцию в пуле по умолчанию. С компилятором можно передать функцию прямо в вызов. Компилятор создаст модуль воркера и зарегистрирует обработчик.

```ts
type Callable = (...args: never[]) => unknown

interface Task<F extends Callable> {
  (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>>
  run(args: Parameters<F>, options?: RunOptions): Promise<Awaited<ReturnType<F>>>
  readonly entry: Entry<F>
}

function thread<F extends Callable>(task: Entry<F> | F): Task<F>
```

`task` принимает извлекаемое при сборке выражение функции или типизированную [ссылку на обработчик](../entry/). Возвращённая функция принимает те же аргументы и возвращает промис результата. Первый вызов лениво создаёт пул. Задачи могут завершаться в другом порядке.

Аргументы передаются при каждом вызове. Компилятор сохраняет снимок обычных захватов при привязке функции. Передавайте изменяемые значения аргументами. Ограничения на значения и общие дескрипторы описаны в [руководстве по данным](../../guide/data/).

Именованная рекурсивная функция может вызвать себя в том же воркере. Отправка отдельной задачи на каждом шаге рекурсии компилятором не поддерживается.

## Ошибки и отмена

Вызов `thread(fn)` без преобразования синхронно выбрасывает `TypeError`. Исключения из воркера приходят как `Error` с исходным именем и сообщением. При отмене промис отклоняется с причиной из `signal.reason`, по дедлайну — с `DOMException` по имени `TimeoutError`. [Коды ошибок пула](../pool/) позволяют распознать переполнение очереди и потерю воркера. Для завершения работы пула по умолчанию вызовите [shutdown()](../shutdown/).

## Пример

С версии `0.1.0-alpha.1` у задачи есть метод `run` и ссылка на регистрацию `entry`. Вызовы `sum(bytes)` и `sum.run([bytes], options)` используют пул по умолчанию. Вызов `workers.run(sum, [bytes], options)` помещает задачу в очередь выбранного пула. Все три используют один и тот же снимок захватов. Настройте [сборщик](../../getting-started/quick-start/) и запустите пример. После передачи буфера его длина равна нулю.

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
