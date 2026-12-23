---
title: Отмена задачи
description: Отменяйте устаревшие запросы, задавайте тайм-аут и останавливайте работу в воркере.
---

Когда пользователь меняет поисковый запрос, отменяйте предыдущий. Возьмите `countOrders` из [быстрого старта](../getting-started/quick-start.md) и замените вызов внутри `try` следующим кодом.

```ts
const controller = new AbortController()
const result = countOrders.run(['777'], { signal: controller.signal, timeoutMs: 2000 })
controller.abort(new Error('Superseded'))
await result.catch((error) => console.log(error.message)) // Superseded
```

Промис завершится с указанной причиной отмены. Если убрать явный вызов `abort`, параметр `timeoutMs` даст задаче две секунды **вместе с ожиданием в очереди**. Если время истечёт, промис завершится с ошибкой `DOMException` по имени `TimeoutError`.

## Как остановить работу в воркере

Передайте [taskSignal()](../api/task-signal.md) операции, которая поддерживает отмену. В этом примере для Node.js 24 мы остановим таймер. Сохраните оба файла в одном каталоге проекта с `@threadlyjs/core` и выполните `node main.mjs`. В консоли появится `Superseded`.

```js title="worker.mjs"
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

```js title="main.mjs"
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

- **Задача в очереди** — Пул удаляет её до запуска.
- **Задача выполняется** — Хост отклоняет промис и отправляет запрос на остановку. Чтобы получить его, вычислительный цикл должен вернуть управление циклу событий воркера. Если через 50 мс воркер всё ещё занят, планировщик выведет его из пула.
- **[parallel()](../api/parallel.md)** — Сигнал прекращает отправку новых задач. Чтобы отменить и текущие задачи, передайте тот же сигнал в `task.run()` или `pool.run()` внутри обработчика.

Отмена не откатывает записи и не возвращает [переданные буферы](data.md). Повторяйте операцию, только если её безопасно выполнить дважды.
