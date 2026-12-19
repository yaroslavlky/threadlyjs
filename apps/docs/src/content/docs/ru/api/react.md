---
title: 'Хуки React'
---

Экспериментальные клиентские хуки из `@threadlyjs/react` для React 18.2 и 19. Для извлечения функций нужны именованные импорты и компилятор. См. [руководство по React](../../integrations/react/).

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
function useSharedValue<T extends Field>(
  initial: T,
  options?: SharedStateOptions,
): { value: Widen<T> }
```

- **useThread** использует пул из одного воркера. Состояние публикует только последний `run`. Новый запуск или размонтирование запрашивают отмену. При отмене или сбое промис `run` отклоняется. `data` изначально равно `undefined` и хранит последний успешный результат.
- **useThreadMemo** сравнивает зависимости через `Object.is` и запускает вычисление после монтирования и изменения зависимости. Укажите захваченные props и состояние идентификаторами в массиве зависимостей. Последняя ошибка доступна в `error`.
- **useThreadReducer** при первом действии запускает выделенный актор и сохраняет исходный reducer и его захваты. Очередь на 64 вызова выполняет действия по порядку. Ошибка отклоняет промис и отбрасывает черновик. Потеря воркера делает актор недоступным до повторного монтирования. При размонтировании очередь закрывается с пятисекундным лимитом.
- **useSharedState** принимает плоскую запись из скалярных значений. **useSharedValue** использует тот же механизм для поля `value`. Исходные данные и режим фиксируются при монтировании. React получает замороженные снимки, поля присваиваются в извлечённой функции.

Режим по умолчанию `shared` требует изоляции и ограничивает размер снимка 65 536 байтами. Для `message` нужен `BroadcastChannel`. Каждая задача получает копию, актор сохраняет свою копию, а хост принимает последнее доставленное изменение каждого поля. Записи могут приходить после результата. Оба режима объединяют обновления React по кадрам.
