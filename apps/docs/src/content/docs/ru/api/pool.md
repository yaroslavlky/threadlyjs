---
title: pool()
description: Как ограничить очередь, отменить задачу через AbortSignal и передать воркеру ArrayBuffer.
---

```ts
function pool(options?: PoolOptions): Pool

type Pool = {
  run<F extends (...args: never[]) => unknown>(
    task: Entry<F> | Task<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>
  batch<F extends (...args: never[]) => unknown>(
    task: Entry<F> | Task<F>,
    calls: readonly Parameters<F>[],
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>[]>
  stats(): PoolStats
  close: (timeoutMs?: number) => Promise<void>
}

interface PoolStats {
  readonly active: number
  readonly queued: number
  readonly workers: number
  readonly retiring: number
}

interface PoolOptions {
  size?: number
  maxQueue?: number
  idleMs?: number
  pipeline?: boolean
}

interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  transfer?: ArrayBuffer[]
}
```

У каждого пула свои воркеры и очередь. Возьмите файл `worker.mjs` из примера с [регистрацией обработчика](../../getting-started/registered-workers/). Сохраните код ниже как `pool.mts` и выполните `node pool.mts` на Node.js 24.

```ts title="pool.mts"
import { entry, pool, ThreadlyError } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const sum = entry<(values: Uint8Array) => number>(source, 'sum@1')
const workers = pool({ size: 2, maxQueue: 8 })
const bytes = new Uint8Array([3, 5])

try {
  const result = await workers.run(sum, [bytes], {
    timeoutMs: 2000,
    transfer: [bytes.buffer],
  })
  console.log(result, bytes.byteLength) // 8 0
} catch (error) {
  if (!(error instanceof ThreadlyError) || error.code !== 'QUEUE_FULL') throw error
  console.log('Busy. The caller still owns', bytes.byteLength, 'bytes.')
} finally {
  await workers.close()
}
```

## Параметры пула

| Параметр   | По умолчанию                                           | Назначение                                                                         |
| ---------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `size`     | Доступный параллелизм минус один, в пределах от 1 до 4 | Максимум воркеров. Можно указать целое число от 1 до 1024.                         |
| `maxQueue` | `2 * size`                                             | Дополнительные места для ожидающих задач. При 0 пул сразу отклоняет лишние вызовы. |
| `idleMs`   | 1000 мс                                                | Сколько времени свободный воркер ждёт следующую задачу.                            |

При `size: 2, maxQueue: 1` две задачи занимают воркеры и одна ждёт. Если все три ещё выполняются или стоят в очереди, четвёртая получает `ThreadlyError: Worker queue is full`. Для длинных списков ограничьте выдачу задач через [parallel()](../parallel/).

## Параметры вызова

Передайте в `workers.run(task, args, options)` результат [thread()](../thread/) или [entry()](../entry/). Пул выбирается для этого вызова. Передача задачи в отдельный пул не запускает пул по умолчанию. Метод `task.run(args, options)` использует те же параметры в пуле по умолчанию.

- `timeoutMs` ограничивает время с момента отправки, включая копирование и ожидание в очереди. По умолчанию ограничения нет.
- `signal` принимает `AbortSignal`. Выполняющаяся задача может получить сигнал через [taskSignal()](../task-signal/) и завершить работу при отмене.
- `transfer` перечисляет уникальные объекты `ArrayBuffer`, доступные через аргументы. В примере весь буфер переходит к задаче при отправке. Исходное представление становится пустым, даже если позже отменить задачу.

## Диагностика

`workers.stats()` возвращает снимок. В `active` входят задачи, получившие слот, включая запуск воркера и ожидание остановки после отмены. В `queued` входят задачи, ожидающие слота. `workers` считает открытые соединения, включая простаивающие. `retiring` показывает, сколько слотов занято завершением или задержкой перед восстановлением. При смене модуля один слот может одновременно учитываться в `active` и `retiring`. Для контроля нагрузки обрабатывайте ошибку `QUEUE_FULL` при отправке. К моменту следующего вызова снимок может устареть.

## Закрытие пула

`close()` прекращает приём задач и даёт принятым вызовам до 5000 мс на завершение. Свой лимит в миллисекундах можно передать в `close(timeoutMs)`. По истечении времени пул отменит оставшиеся задачи. При этом промисы оставшихся задач получают `ThreadlyError: Pool shutdown timed out`. Повторные вызовы закрытия возвращают тот же промис. Неверный тайм-аут вызывает синхронный `RangeError`. Пул по умолчанию закрывается через [shutdown()](../shutdown/).

## Ошибки

Недопустимые параметры пула вызывают `RangeError`. `size` и `maxQueue` — безопасные целые числа, причём `maxQueue` не превышает `Number.MAX_SAFE_INTEGER - size`. `idleMs` и тайм-аут закрытия задаются целым числом от 0 до 2³¹ − 1 мс. Дедлайн задачи `timeoutMs` задаётся от 1 до 2³¹ − 1 мс.

При отмене `run()` возвращает отклонённый промис с причиной отмены. При превышении дедлайна возникает `DOMException` по имени `TimeoutError`, при неверном списке передачи — `TypeError`. Исключения задачи приходят как `Error` с исходным именем и сообщением. [Отмена](../../guide/cancellation/) не возвращает буфер.

Ошибки планировщика и соединения имеют тип `ThreadlyError` из `@threadlyjs/core`. Поле `code` имеет тип `ThreadlyErrorCode`.

| Код                            | Что произошло                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `QUEUE_FULL`                   | Все места заняты. Буфер остаётся у вызывающего кода.                                           |
| `POOL_CLOSED`                  | Закрытие уже началось.                                                                         |
| `SHUTDOWN_TIMEOUT`             | Время на завершение принятых задач истекло.                                                    |
| `WORKER_FAILED`                | Транспорт сообщил о сбое. Исходная ошибка доступна через `cause`. Автоматического повтора нет. |
| `RECOVERY_EXHAUSTED`           | После повторных сбоев планировщик отклонил очередь для этого модуля.                           |
| `STARTUP_TIMEOUT`              | Воркер не прислал реестр за 10 секунд.                                                         |
| `UNKNOWN_TASK`                 | В реестре нет запрошенного ключа. Проверьте версии файлов.                                     |
| `INVALID_PROTOCOL`             | Формат ответа или версия протокола не прошли проверку.                                         |
| `WORKER_BUSY`, `WORKER_CLOSED` | Прямой вызов через `Connection` попал в занятое или закрытое соединение.                       |

## Короткие задачи

В примере выше вызов `await workers.batch(sum, [[Uint8Array.of(1, 2)], [Uint8Array.of(4)]])` вернёт `[3, 4]`. Один воркер обработает вызовы по порядку. Весь пакет занимает одно место, получает один сигнал отмены и один срок выполнения. Повторные ссылки на одни и те же объекты в аргументах, захваченных данных и результатах могут сохраняться внутри пакета. Первая ошибка останавливает пакет. Ранее выполненные изменения сохраняются, частичные результаты не возвращаются.

Параметр `pipeline: true` позволяет заранее отправить занятому воркеру ещё одну задачу из того же модуля, когда все воркеры заняты. По умолчанию режим выключен. Для обеих задач должны отсутствовать `signal` и `timeoutMs`. Обработчики выполняются последовательно. Обе отправленные задачи входят в `active` и учитываются в общем лимите `size + maxQueue`. При сбое воркера можно потерять обе задачи. Автоматического повтора нет.
