---
title: 'Отмена задачи'
---

Используйте явный [пул](../../api/pool/) с зарегистрированным обработчиком. Отменяйте устаревшие запросы, задавайте дедлайн с учётом очереди и закрывайте пул при завершении работы владельца.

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

У каждого вызова свой сигнал. В `parallel(..., { signal })` отмена останавливает запуск новых элементов. Для отмены активных задач передайте этот же сигнал в `pool.run()` внутри функции обработки элемента. Отмена не возвращает переданные буферы и не откатывает записи. Повторяйте только операции, которые допускают двойной запуск.
