---
title: React
description: Как выполнять вычисления в воркере и показывать результаты в React.
---

Хуки пока экспериментальные. В проекте на React 18.2 или 19 подключите [плагин для Vite](../vite/) и установите пакеты.

```sh
npm install @threadlyjs/core@next @threadlyjs/react@next
npm install -D @threadlyjs/unplugin@next
```

Чтобы посмотреть пример из репозитория, выполните в корне `pnpm build` и `pnpm exec vite examples/react`. Приложение фильтрует миллион сгенерированных заказов и показывает прогресс отдельного подсчёта.

## Пересчёт при изменении запроса

В рабочем примере генерация заказов и подсчёт сводки находятся в импортируемом модуле. Передавайте в воркер только строку запроса и выводите число совпадений из ответа.

```tsx
import { useThreadMemo } from '@threadlyjs/react'
import { summarize } from './orders.js'

function Results({ query }: { query: string }) {
  const { data, pending, error } = useThreadMemo(() => summarize(query), [query])

  if (error != null) return <p role="alert">{String(error)}</p>
  return <output aria-busy={pending}>{data?.count ?? 0} matches</output>
}
```

Откройте пример и введите `777`. Сводка покажет 3 700 совпадений. Запустите отдельное сканирование и измените запрос, пока обновляется прогресс. Предыдущий результат остаётся на экране до завершения нового поиска. JSX оставляйте в компоненте, захваченные props и состояние перечисляйте по имени в массиве зависимостей. Отмена, очистка и контракты состояния описаны в [справочнике хуков](../../api/react/).

[Полный пример анализа заказов](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/react)

## Последовательная отправка действий

```tsx
import { useThreadReducer } from '@threadlyjs/react'

function Counter() {
  const [count, dispatch] = useThreadReducer((n: number, by: number) => n + by, 0)
  return <button onClick={() => dispatch(1).catch(console.error)}>{count}</button>
}
```

Первое действие запускает актора. Он сохраняет исходный редьюсер и захваченные значения до размонтирования. Очередь вмещает до 64 вызовов, включая активный. Если воркер завершился аварийно, заново смонтируйте компонент для создания нового актора.

## Как показывать прогресс

На страницах без изоляции явно включите режим сообщений для каждого хука состояния.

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

Воркер считает пустые строки и сообщает о прогрессе раз в тысячу строк. Результат задачи и сообщения приходят независимо, поэтому завершение определяйте по `pending`.

Та же опция доступна для `useSharedState({ done: false }, { mode: 'message' })`. Задача получает копию полей при отправке, а редьюсер сохраняет свою копию на весь срок жизни. Изменения передаются в React через `BroadcastChannel`. Для каждого поля используется последнее полученное значение. Воркеры не видят изменения друг друга в реальном времени.

Режим по умолчанию `shared` требует [изоляции страницы](../../getting-started/requirements/). Каждое присваивание публикует полный снимок JSON размером до 65 536 байт UTF-8. В разработке включите заголовки в [настройках Vite](../vite/). Без изоляции возникнет ошибка.

Режим выбирается при монтировании. В обоих режимах уведомления React объединяются в пределах кадра анимации. Отмена задачи не откатывает записи в общую память и не отзывает отправленные сообщения.
