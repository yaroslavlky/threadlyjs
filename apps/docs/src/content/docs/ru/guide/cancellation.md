---
title: 'Отмена задачи'
---

Передайте `signal` и `timeoutMs` в метод `run` задачи. Например, поиск в интерфейсе может отменять предыдущий запрос при каждом изменении строки. В [приложении с гистограммой](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/exposure) при выборе следующей фотографии отменяется предыдущий анализ.

```ts
const controller = new AbortController()
const result = countOrders.run(['777'], { signal: controller.signal, timeoutMs: 2000 })
controller.abort(new Error('Superseded'))
await result.catch((error) => console.log(error.message)) // Superseded
```

Здесь `countOrders` взят из [быстрого старта](../../getting-started/quick-start/). Если нужен отдельный лимит воркеров, передайте задачу в [pool.run()](../../api/pool/). Для модуля с ручной регистрацией действуют те же правила.

Сохраните оба файла в одном проекте с Node.js 24, ESM и `@threadlyjs/core@next`. Выполните `node main.mjs`. Причина отмены выводится, даже если воркер ещё загружается.

```js title="worker.mjs"
// worker.mjs
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

```js title="main.mjs"
// main.mjs
import { entry, pool } from '@threadlyjs/core'

const pause = entry(new URL('./worker.mjs', import.meta.url), 'pause@1')
const workers = pool({ size: 1 })
const controller = new AbortController()

try {
  await workers.run(pause, [1]) // Start and warm the worker.
  const call = workers.run(pause, [1000], { signal: controller.signal, timeoutMs: 2000 })
  setTimeout(() => controller.abort(new Error('Superseded')), 25)
  await call
} catch (error) {
  console.log(error.message) // Superseded
} finally {
  await workers.close()
}
```

## Что происходит при отмене

Задача в очереди удаляется. У активной задачи отклоняется промис на хосте. Воркер получает запрос остановки. Его [taskSignal()](../../api/task-signal/) можно передать в операцию с поддержкой отмены, как таймеру в примере. Вычислительный цикл должен отдавать управление циклу событий воркера, чтобы получить сообщение. Планировщик выводит воркер из пула, если тот остаётся занят через 50 мс после запроса остановки. По дедлайну промис отклоняется с `DOMException` по имени `TimeoutError`.

У каждого вызова свой сигнал. В `parallel(..., { signal })` отмена останавливает запуск новых элементов. Для отмены активных задач передайте этот же сигнал в `task.run()` или `pool.run()` внутри функции обработки элемента. Отмена не возвращает переданные буферы и не откатывает записи. Повторяйте только операции, которые допускают двойной запуск.
