---
title: 'watch(), mutex(), channel(), barrier()'
---

## watch()

```ts
function watch(
  state: SharedBrand | FixedBrand | SharedJson<unknown>,
  changed: (version: number) => void,
): () => void
```

Следит за [общей записью](../shared/), [фиксированной схемой](../fixed/) или [документом JSON](../shared-json/). Обработчик получает номер версии, который может переполниться. Несколько изменений могут дать одно уведомление. Для согласованного чтения нескольких полей используйте блокировку или снимок JSON. Возвращённая функция снимает подписку. При неподдерживаемом дескрипторе вызов выбрасывает `TypeError`.

## mutex()

```ts
type MutexRelease = (() => void) & { readonly owner: number }

interface Mutex {
  reserveOwner(): number
  lock(options?: { signal?: AbortSignal; owner?: number }): Promise<MutexRelease>
  poison(owner: number): boolean
}

function mutex(): Mutex
```

Блокировка хранится в общей памяти. Захватывайте её асинхронно и освобождайте в `finally`. Порядок выдачи не определён. Если опустить `owner`, выделяется новый токен. Повторно передайте явный токен для обнаружения рекурсивного захвата. Без токена повторный захват ждёт освобождения. Отмена ожидающего отклоняет его промис и не освобождает текущую блокировку. После подтверждённой потери владельца `poison(owner)` отключает блокировку навсегда. Если токен уже не владеет блокировкой, возвращается `false`. Захват и освобождение отключённой блокировки вызывают `MutexPoisonedError`.

## channel()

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

**Экспериментальный API.** Очередь FIFO в одной среде JavaScript. Ёмкость задаётся неотрицательным безопасным целым числом. Ноль означает прямую передачу получателю. При заполненной очереди `send()` ждёт. Закрытие отклоняет ожидающие и новые отправки. Получатели сначала забирают оставшиеся значения, затем получают `{ done: true, value: undefined }`. Сигнал отменяет отдельное ожидание. Недопустимая ёмкость вызывает `RangeError`.

## barrier()

```ts
interface Barrier {
  wait(options?: WaitOptions): Promise<void>
  close(): void
}

function barrier(parties: number): Barrier
```

**Экспериментальный API.** Освобождает группу ожидающих после `parties` вызовов в одной среде. Число участников должно быть положительным безопасным целым, иначе возникает `RangeError`. Отмена одного ожидающего отклоняет всю текущую группу. Следующий вызов начинает новую группу. Закрытие отклоняет текущие и будущие вызовы. Каналы и барьеры остаются в среде, которая их создала.
