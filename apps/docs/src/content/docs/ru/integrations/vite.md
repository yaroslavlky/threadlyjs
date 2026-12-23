---
title: Браузер и Vite
description: Запустите фильтр в Vite, сравните его с обычными сообщениями и опубликуйте файлы воркера.
---

Установите [два пакета](../getting-started/quick-start.md) и добавьте плагин в `vite.config.ts`. Если в проекте нет `"type": "module"`, назовите файл `vite.config.mts`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Vite собирает функцию из `thread()` в отдельный модуль воркера. Обычным задачам для обмена сообщениями не нужны заголовки изоляции.

## Сравнение способов запуска

Запустите [пример с тремя режимами](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/responsiveness) из корня репозитория Threadly.

```sh
pnpm build
pnpm exec vite examples/responsiveness
```

Откройте адрес из вывода Vite. Попробуйте вводить текст во время поиска в каждом режиме. По запросу `777` все три режима найдут 3 700 заказов. Поиск в основном потоке задержит отрисовку следующего кадра. Обе версии с воркером передадут только текст запроса и вернут одну и ту же сводку. Сравните отдельно [время до результата и паузы между кадрами](../guide/performance.md).

Вариант с Threadly использует [тот же фильтр](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/react/orders.ts), что и пример с React.

```ts title="main.ts"
import { thread } from '@threadlyjs/core'
import { summarize } from '../react/orders.js'

const filterOrders = thread((query: string) => summarize(query))
const result = await filterOrders('777')
```

Для обмена обычными сообщениями поместите фильтр в файл воркера и обработайте ответ на странице.

```ts
// native.ts
import { summarize } from '../react/orders.js'

self.addEventListener('message', (event: MessageEvent<string>) => {
  self.postMessage(summarize(event.data))
})
```

```ts
// main.ts
const worker = new Worker(new URL('./native.ts', import.meta.url), { type: 'module' })

worker.addEventListener('message', ({ data }) => console.log(data), { once: true })
worker.postMessage('777')
```

[Полный пример](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/main.ts) обрабатывает ошибки, выполняет по одному запросу за раз и завершает воркер при уходе со страницы. Для одновременных запросов понадобится ещё и сопоставлять ответы с вызовами. Для поиска по мере ввода и вывода прогресса откройте [версию на React](react.md).

## Разработка и развёртывание

Опубликуйте файлы воркера по базовому пути, указанному в Vite. Разрешите загрузку воркеров со своего сайта в политике безопасности контента (CSP).

- Для **общей памяти** используйте `threadly({ crossOriginIsolation: true })`.
- Для [**доступа к DOM**](browser.md) дополнительно включите `dom` и установите `@threadlyjs/browser`.
- Для **обычных задач** и [режима сообщений в React](react.md#как-показывать-прогресс) достаточно `threadly()`.

Vite добавляет [заголовки изоляции](../getting-started/requirements.md) при разработке и предпросмотре. Для опубликованного сайта настройте их на сервере или CDN. Если при запуске второго воркера в WebKit возникает `WORKER_FAILED`, проверьте наличие `Cross-Origin-Embedder-Policy` в ответах `304 Not Modified`.

## Astro

Добавьте плагин в `vite.plugins`. Серверный компонент может импортировать определение задачи. Вызывайте задачу в клиентском скрипте после монтирования.
