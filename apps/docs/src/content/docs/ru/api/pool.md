---
title: pool()
description: Как ограничить очередь, отменить задачу через AbortSignal и передать воркеру ArrayBuffer.
---

```ts
function pool(options?: PoolOptions): Pool

type Pool = {
  run<F extends (...args: never[]) => unknown>(
    task: Entry<F>,
    args: Parameters<F>,
    options?: RunOptions,
  ): Promise<Awaited<ReturnType<F>>>
  close: (timeoutMs?: number) => Promise<void>
}

interface PoolOptions {
  size?: number
  maxQueue?: number
  idleMs?: number
}

interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  transfer?: ArrayBuffer[]
}
```

У каждого пула свои воркеры и очередь. Возьмите файл `worker.mjs` из примера с [регистрацией обработчика](../../getting-started/registered-workers/). Сохраните код ниже как `pool.mts` и выполните `node pool.mts` на Node.js 24.

```ts title="pool.mts"
import { entry, pool } from '@threadlyjs/core'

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

При `size: 2, maxQueue: 1` две задачи занимают воркеры и одна ждёт. Если все три ещё выполняются или стоят в очереди, четвёртая получает `Error: Worker queue is full`. Для длинных списков ограничьте выдачу задач через [parallel()](../parallel/).

## Параметры вызова

`workers.run(entry, args, options)` принимает ссылку на зарегистрированный обработчик. Функция, которую возвращает `thread()`, уже привязана к пулу по умолчанию.

- `timeoutMs` ограничивает время с момента отправки, включая копирование и ожидание в очереди. По умолчанию ограничения нет.
- `signal` принимает `AbortSignal`. Выполняющаяся задача может получить сигнал через [taskSignal()](../task-signal/) и завершить работу при отмене.
- `transfer` перечисляет уникальные объекты `ArrayBuffer`, доступные через аргументы. В примере весь буфер переходит к задаче при отправке. Исходное представление становится пустым, даже если позже отменить задачу.

## Закрытие пула

`close()` прекращает приём задач и даёт принятым вызовам до 5000 мс на завершение. Свой лимит в миллисекундах можно передать в `close(timeoutMs)`. По истечении времени пул отменит оставшиеся задачи. При этом промисы оставшихся задач получают `Error: Pool shutdown timed out`. Повторные вызовы закрытия возвращают тот же промис. Неверный тайм-аут вызывает синхронный `RangeError`. Пул по умолчанию закрывается через [shutdown()](../shutdown/).

## Ошибки

Недопустимые параметры пула вызывают `RangeError`. `size` и `maxQueue` — безопасные целые числа, причём `maxQueue` не превышает `Number.MAX_SAFE_INTEGER - size`. `idleMs` и тайм-аут закрытия задаются целым числом от 0 до 2³¹ − 1 мс. Дедлайн задачи `timeoutMs` задаётся от 1 до 2³¹ − 1 мс.

`run()` отклоняется с причиной сигнала отмены, с `DOMException` по имени `TimeoutError` при истечении дедлайна или с `Error`, например `Worker queue is full` и `Pool is closed`. Неверные или недостижимые элементы списка передачи приводят к `TypeError`. Исключение из задачи приходит как `Error` с исходным именем и сообщением. При гибели воркера активный вызов отклоняется без повтора. См. [отмену и дедлайны](../../guide/cancellation/).
