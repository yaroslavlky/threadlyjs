---
title: 'watch(), mutex(), channel(), barrier()'
---

Защитите изменение остатков общей блокировкой. Все участники, которым нужна согласованная пара полей, должны брать ту же блокировку.

```ts
import { mutex, shared, watch } from '@threadlyjs/core'

const stock = shared({ available: 2, sold: 0 })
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

Следит за [общей записью](../shared/), [фиксированной схемой](../fixed/) или [документом JSON](../shared-json/). Обработчик получает номер версии, который может переполниться. Несколько изменений могут дать одно уведомление. Для согласованного чтения нескольких полей используйте блокировку или снимок JSON. Возвращённая функция снимает подписку. При неподдерживаемом дескрипторе вызов выбрасывает `TypeError`.

## mutex()

Блокировка хранится в общей памяти. Захватывайте её асинхронно и освобождайте в `finally`. Порядок выдачи не определён. Если опустить `owner`, выделяется новый токен. Повторно передайте явный токен для обнаружения рекурсивного захвата. Без токена повторный захват ждёт освобождения. Отмена ожидающего отклоняет его промис и не освобождает текущую блокировку. После подтверждённой потери владельца `poison(owner)` отключает блокировку навсегда. Если токен уже не владеет блокировкой, возвращается `false`. Захват и освобождение отключённой блокировки вызывают `MutexPoisonedError`.

## channel()

```ts
import { channel } from '@threadlyjs/core'

const queue = channel<number>(1)
await queue.send(42)
queue.close()
console.log(await queue.receive()) // { value: 42, done: false }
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
  state: SharedBrand | FixedBrand | SharedJson<unknown>,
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
