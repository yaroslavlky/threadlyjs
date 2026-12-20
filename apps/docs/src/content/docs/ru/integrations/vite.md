---
title: Браузер и Vite
description: Как запустить задачу в браузере через Vite или Astro и включить заголовки изоляции.
---

Установите `@threadlyjs/core@next` и добавьте `@threadlyjs/unplugin@next` в зависимости для разработки. Для обычных задач достаточно такой настройки в `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Плагин извлекает функцию из `thread()` в отдельный модуль. Начните с примера ниже. Он использует только обмен сообщениями, поэтому заголовки изоляции не нужны.

## Сравнение способов запуска

Запустите [пример с тремя режимами](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/responsiveness) из репозитория Threadly.

```sh
pnpm build
pnpm exec vite examples/responsiveness
```

Откройте адрес из вывода Vite. Для запроса `777` каждый режим найдёт 3 700 заказов. Попробуйте вводить текст во время вычисления. При запуске в основном потоке вычисление должно завершиться до отрисовки следующего кадра. Обе версии с воркером передают только строку запроса и возвращают одинаковую сводку. Пример показывает время до результата и самый длинный интервал между кадрами. См. [замеры и методику](../../guide/performance/).

На стороне вызова Threadly сводит создание воркера и обмен сообщениями к типизированной задаче.

```ts title="main.ts"
import { thread } from '@threadlyjs/core'
import { summarize } from '../react/orders.js'

const filterOrders = thread((query: string) => summarize(query))
const result = await filterOrders('777')
```

Сравните этот вызов с минимальной нативной версией. Первый фрагмент входит в модуль воркера, второй — в код на странице.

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

В полном примере промис разрешается при получении ответа. Пример обрабатывает ошибки, выполняет по одному запросу за раз и завершает воркер при уходе со страницы. Для одновременных запросов добавьте собственные идентификаторы и сопоставляйте ответы. [Модуль воркера](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/native.ts) · [Вызов и завершение](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/main.ts)

Для пересчёта по мере ввода и вывода прогресса откройте [версию на React](../react/).

## Разработка и развёртывание

Плагин извлекает задачи до удаления синтаксиса TypeScript. Vite учитывает базовый путь приложения при загрузке воркеров. Разрешите загрузку воркеров со своего сайта в политике безопасности контента (CSP).

Для общей памяти замените `threadly()` на `threadly({ crossOriginIsolation: true })`. Плагин добавит [заголовки изоляции](../../getting-started/requirements/) в режиме разработки и предпросмотра. Для обычных задач и [режима сообщений в React](../react/) эта опция не нужна.

Статические файлы сами не задают заголовки. Настройте их на сервере или CDN. Перед включением изоляции проверьте сторонние скрипты, встроенные страницы и всплывающие окна авторизации.

В WebKit при повторном запуске воркера проверка COEP выполняется и для ответа `304 Not Modified`. Если первый вызов работает, а при параллельной загрузке того же модуля возникает `WORKER_FAILED`, проверьте заголовок `Cross-Origin-Embedder-Policy` в ответах 304. В режиме изоляции адаптер Vite выставляет заголовки до проверки кэша.

## Astro

Добавьте тот же плагин в `vite.plugins`. Серверный компонент может импортировать определение задачи. Вызывайте её из клиентского скрипта после монтирования. Интеграционный тест Astro проверяет на пользовательском HTML-элементе, что после перезагрузки в режиме разработки воркер запускает обновлённый код.
