---
title: 'Хуки React'
---

**Экспериментальный API.** Чтобы повторять поиск при каждом изменении `query`, используйте `useThreadMemo`. Клиентские хуки работают с React 18.2 и 19. Для функций воркера нужны именованные импорты и [компилятор Threadly](../integrations/react.md).

```tsx
import { useThreadMemo } from '@threadlyjs/react'

export function Matches({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => {
    let count = 0
    for (let id = 1; id <= 1_000_000; id++) {
      if (String(id).includes(query)) count++
    }
    return count
  }, [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data ?? '…'}</output>
}
```

## Как это работает

- **По команде пользователя** вызывайте `run` из `useThread`. У хука один воркер. Новый запуск или размонтирование запрашивает отмену предыдущей задачи. Только последний запуск может обновить состояние. При отмене или ошибке `run` отклоняет промис. В `data` остаётся последний успешный результат, изначально там `undefined`.
- **При изменении данных** используйте `useThreadMemo`. Перечислите имена захваченных пропсов и переменных состояния прямо в массиве зависимостей. Хук запускает задачу после монтирования и при изменении зависимостей по `Object.is`. Последняя ошибка доступна в `error`.
- **Для последовательных действий** выберите `useThreadReducer`. Первый `dispatch` создаёт актор с исходным редьюсером и захваченными значениями. Очередь вмещает до 64 вызовов. При ошибке действие отклоняет промис и отбрасывает черновик. После потери воркера смонтируйте компонент заново. При размонтировании принятые вызовы получают 5 секунд на завершение.
- **Для отображения прогресса** подойдёт `useSharedState` с плоской записью скалярных значений или `useSharedValue` с одним полем `value`. Начальные данные и режим задаются при монтировании. Меняйте поля в функции воркера. React получает неизменяемые снимки.

Режим по умолчанию `shared` требует изоляции и выделяет 64 КиБ для данных. Одновременный доступ к полям может вызвать `BusyError`. Для `message` нужен `BroadcastChannel`. Каждая задача получает копию, актор сохраняет свою копию, а хост принимает последнее доставленное изменение каждого поля. Записи могут приходить после результата. Оба режима объединяют обновления React по кадрам.

## Отображение графа

Для существующего [общего графа](shared.md) вызовите `const snapshot = useSharedSnapshot(state)` из `@threadlyjs/react`. Показывайте `snapshot.samples.length`, а воркерам передавайте сам `state`. Хук объединяет обновления за кадр. Не пересоздавайте граф при каждом рендере. Перед закрытием графа размонтируйте подписанные компоненты. Экспериментальный хук требует изоляции страницы.

## Техническая справка

| API                                 | Описание                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `useThread(fn)`                     | Возвращает run, data, pending и error. Публикует результат последнего вызова. |
| `useThreadMemo(fn, deps)`           | Пересчитывает после монтирования и при изменении зависимостей.                |
| `useThreadReducer(fn, initial)`     | Состояние и асинхронная отправка действий одному актору.                      |
| `useSharedState(initial, options?)` | Неизменяемый снимок плоской записи.                                           |
| `useSharedValue(initial, options?)` | Снимок с одним полем value.                                                   |
| `mode`                              | По умолчанию shared требует изоляции. Режиму message нужен BroadcastChannel.  |

## Типы TypeScript

```ts
interface ThreadResult<T> {
  data: T | undefined
  pending: boolean
  error: unknown
}

interface ThreadTask<Args extends unknown[], T> extends ThreadResult<T> {
  run(...args: Args): Promise<T>
}

type ThreadDispatch<State, Action> = (action: Action) => Promise<State>
type Field = string | number | boolean | null
type Fields = Record<string, Field>
type Widen<T> = T extends number
  ? number
  : T extends boolean
    ? boolean
    : T extends string
      ? string
      : null
type Snapshot<T> = { -readonly [K in keyof T]: Widen<T[K]> }

interface SharedStateOptions {
  mode?: 'shared' | 'message'
}

function useThread<Args extends unknown[], Result>(
  task: (...args: Args) => Result,
): ThreadTask<Args, Awaited<Result>>
function useThreadMemo<Result>(
  compute: () => Result,
  dependencies: DependencyList,
): ThreadResult<Awaited<Result>>
function useThreadReducer<State, Action>(
  reducer: (state: State, action: Action) => State | Promise<State>,
  initial: State,
): [State, ThreadDispatch<State, Action>]
function useSharedState<T extends Fields>(initial: T, options?: SharedStateOptions): Snapshot<T>
function useSharedSnapshot<T extends object>(graph: SharedHandle<T>): Readonly<T>
function useSharedValue<T extends Field>(
  initial: T,
  options?: SharedStateOptions,
): { value: Widen<T> }
```
