---
title: 'watch(), mutex(), channel(), barrier()'
---

При продаже меняются и `available`, и `sold`. Чтобы всегда видеть согласованную пару значений, читайте и меняйте оба поля под одним `mutex()`. Подписка `watch()` подскажет, когда перечитать данные.

```ts
import { fixed, mutex, watch } from '@threadlyjs/core'

const stock = fixed({ available: 'i32', sold: 'i32' })
stock.available = 2
const guard = mutex()
const unsubscribe = watch(stock, (version) => console.log(version))
try {
  const release = await guard.lock()
  try {
    stock.available -= 1
    stock.sold += 1
  } finally {
    release()
  }
} finally {
  unsubscribe()
}
```

## watch()

Следит за [общим графом](shared.md), [фиксированной схемой](fixed.md) или [документом JSON](shared-json.md). Обработчик получает номер версии, который может переполниться. Несколько изменений могут дать одно уведомление. Для согласованного чтения нескольких полей сделайте снимок графа или JSON-документа. Для фиксированной схемы возьмите ту же блокировку, что и при записи. Возвращённая функция снимает подписку. При неподдерживаемом дескрипторе вызов выбрасывает `TypeError`.

## mutex()

Дождитесь `lock()` и обязательно вызовите функцию освобождения в `finally`. Порядок выдачи блокировки не гарантирован. Отмена ожидания отклоняет промис с причиной отмены и оставляет блокировку у владельца.

- Без `owner` каждый вызов получает новый токен. Если захватить блокировку дважды, второй вызов будет ждать освобождения. Чтобы обнаружить повторный захват, передавайте один токен явно.
- Если владелец точно завершился, вызовите `poison(owner)`. Если токен уже не владеет блокировкой, метод вернёт `false`. Иначе блокировка навсегда станет недоступной. Попытка захватить или освободить её вызовет `MutexPoisonedError`.

## channel()

```ts
import { channel } from '@threadlyjs/core'

const queue = channel<number>(1)
await queue.send(42)
queue.close()
console.log(await queue.receive()) // { done: false, value: 42 }
```

**Экспериментальный API.** Очередь FIFO в одной среде JavaScript. Ёмкость задаётся неотрицательным безопасным целым числом. Ноль означает прямую передачу получателю. При заполненной очереди `send()` ждёт. Закрытие отклоняет ожидающие и новые отправки. Получатели сначала забирают оставшиеся значения, затем получают `{ done: true, value: undefined }`. Сигнал отменяет отдельное ожидание. Недопустимая ёмкость вызывает `RangeError`.

## barrier()

```ts
import { barrier } from '@threadlyjs/core'

const gate = barrier(2)
await Promise.all([gate.wait(), gate.wait()])
gate.close()
```

**Экспериментальный API.** Освобождает группу ожидающих после `parties` вызовов в одной среде. Число участников должно быть положительным безопасным целым, иначе возникает `RangeError`. Отмена одного ожидающего отклоняет всю текущую группу. Следующий вызов начинает новую группу. Закрытие отклоняет текущие и будущие вызовы. Каналы и барьеры остаются в среде, которая их создала.

## Техническая справка

| API                     | Описание                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `watch(state, changed)` | Уведомления о версии. Возвращает функцию отписки.                                              |
| `mutex()`               | Общая блокировка. Дождитесь lock() и освободите в finally.                                     |
| `channel(capacity)`     | Локальная очередь. При нуле отправитель ждёт получателя.                                       |
| `barrier(parties)`      | Локальная точка встречи. Положительное целое задаёт размер группы.                             |
| `signal`                | Необязателен для lock, send, receive и wait. Отмена на барьере прерывает ожидание всей группы. |

## Типы TypeScript

```ts
function watch(
  state: SharedHandle | FixedBrand | SharedJson<unknown>,
  changed: (version: number) => void,
): () => void
```

```ts
type MutexRelease = (() => void) & { readonly owner: number }

interface Mutex {
  reserveOwner(): number
  lock(options?: { signal?: AbortSignal; owner?: number }): Promise<MutexRelease>
  poison(owner: number): boolean
}

function mutex(): Mutex
```

```ts
interface WaitOptions {
  signal?: AbortSignal
}

interface Channel<T> {
  send(value: T, options?: WaitOptions): Promise<void>
  receive(options?: WaitOptions): Promise<IteratorResult<T, undefined>>
  close(): void
}

function channel<T>(capacity: number): Channel<T>
```

```ts
interface Barrier {
  wait(options?: WaitOptions): Promise<void>
  close(): void
}

function barrier(parties: number): Barrier
```
