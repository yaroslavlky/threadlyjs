---
title: React
description: Запускайте поиск при изменении props, обрабатывайте действия по порядку и показывайте прогресс.
---

Для пересчёта при изменении props используйте `useThreadMemo`, для запуска по кнопке — `useThread`, для хранения состояния в воркере — `useThreadReducer`. Эти [хуки](../api/react.md) экспериментальные. В проекте на React 18.2 или 19 подключите [плагин Vite](vite.md) и установите пакеты.

```sh
npm install @threadlyjs/core @threadlyjs/react
npm install -D @threadlyjs/unplugin
```

## Пересчёт при изменении запроса

В [примере поиска](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react) воркер генерирует миллион заказов и считает совпадения. Между потоками передаются только запрос и сводка. Оставьте JSX в компоненте, а захваченные props и переменные состояния перечислите по имени в массиве зависимостей.

```tsx
import { useThreadMemo } from '@threadlyjs/react'
import { summarize } from './orders.js'

function Results({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => summarize(query), [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.count ?? 0} matches</output>
}
```

В корне репозитория выполните `pnpm build` и `pnpm exec vite examples/react`. Введите `777`. Вы увидите 3 700 совпадений. Измените запрос ещё раз. Пока `pending` равен `true`, предыдущая сводка останется на экране.

## Последовательная отправка действий

Используйте редьюсер, если каждое действие зависит от результата предыдущего.

```tsx
import { useThreadReducer } from '@threadlyjs/react'

function Counter() {
  const [count, dispatch] = useThreadReducer((n: number, by: number) => n + by, 0)
  return <button onClick={() => dispatch(1).catch(console.error)}>{count}</button>
}
```

Первое действие запускает актора. Он сохраняет исходный редьюсер и захваченные значения до размонтирования. Очередь вмещает до 64 вызовов, включая активный. Если воркер завершился аварийно, заново смонтируйте компонент для создания нового актора.

## Как показывать прогресс

Воркер считает пустые строки и сообщает о прогрессе раз в тысячу строк. Пример работает без изоляции страницы, поскольку в `useSharedValue` явно включён режим сообщений.

```tsx
import { useSharedValue, useThread } from '@threadlyjs/react'

function Scan({ rows }: { rows: string[] }) {
  const progress = useSharedValue(0, { mode: 'message' })
  const { run, pending, data, error } = useThread((input: string[]) => {
    progress.value = 0
    let empty = 0
    for (let i = 0; i < input.length; i++) {
      if (!input[i]?.trim()) empty++
      if ((i + 1) % 1000 === 0) progress.value = (i + 1) / input.length
    }
    progress.value = 1
    return empty
  })

  return (
    <>
      <button disabled={pending} onClick={() => run(rows).catch(console.error)}>
        Проверить строки
      </button>
      <progress value={progress.value} max={1} />
      <output>{error ? String(error) : data}</output>
    </>
  )
}
```

Результат и сообщения приходят независимо, поэтому завершение определяйте по `pending`. Выберите режим при монтировании `useSharedValue` или `useSharedState`.

- **`message`** — Задача получает копию полей при отправке, а редьюсер сохраняет свою копию на весь срок жизни. Изменения приходят в React через `BroadcastChannel`. Для каждого поля используется последнее полученное значение. Воркеры не видят изменения друг друга в реальном времени.
- **`shared`** (по умолчанию) — Требует [изоляции страницы](../getting-started/requirements.md). Воркеры меняют отдельные поля в общей области памяти на 64 КиБ. При одновременном доступе возможна ошибка `BusyError`.

В обоих режимах React получает обновления раз в кадр. Отмена задачи не откатывает записи в общую память и не отзывает отправленные сообщения.
