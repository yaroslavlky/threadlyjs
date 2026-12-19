---
title: parallel()
description: Как ограничить число одновременных вызовов и сохранить порядок результатов.
---

```ts
interface ParallelOptions {
  concurrency?: number
  signal?: AbortSignal
}

function parallel<T, Result>(
  items: readonly T[],
  task: (item: T) => Result,
  options?: ParallelOptions,
): Promise<Awaited<Result>[]>
```

Используйте `parallel(items, task, options)`, когда элементов больше, чем пул может принять за раз. Параметр `concurrency` ограничивает число одновременных вызовов. По умолчанию их три. Для работы в воркерах передайте функцию, созданную через [thread()](../thread/). Обычная функция выполняется в вызывающем потоке.

```ts
import { parallel, shutdown, thread } from '@threadlyjs/core'

const square = thread((n: number) => n * n)
try {
  const values = await parallel([2, 3, 4], square, { concurrency: 2 })
  console.log(values) // [4, 9, 16]
} finally {
  await shutdown()
}
```

## Порядок и отмена

В примере сначала отправляются два вызова. Как только любой из них завершится, можно отправить третий. Порядок результатов совпадает с порядком входных данных. Сколько воркеров сможет работать одновременно, определяет пул.

Передайте `signal`, чтобы остановить выдачу новых задач. При отмене или ошибке `parallel` ждёт завершения активных вызовов и затем отклоняет промис. Чтобы прервать и активную задачу, передайте этот же сигнал в [pool.run](../pool/) внутри функции.

`concurrency` принимает положительное безопасное целое число. Неверный лимит приводит к `RangeError`, а аргумент, который не является функцией, — к `TypeError`. После завершения активных вызовов промис отклоняется с первым полученным исключением или причиной отмены.
