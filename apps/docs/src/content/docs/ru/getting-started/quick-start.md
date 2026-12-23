---
title: Быстрый старт со сборщиком
description: Найдите заказы среди миллиона номеров в воркере с Vite или esbuild.
---

Сколько номеров от 1 до 1 000 000 содержат `777`? Пока воркер их считает, страница реагирует на ввод, а сервер может отвечать на другие запросы. Попробуем это в существующем проекте с Vite или esbuild.

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/unplugin
```

Выберите **одну** из двух конфигураций. [Код задачи](#запуск-задачи-в-воркере) одинаковый. Для отдельного скрипта подойдёт [загрузчик Node.js](../integrations/node.md).

## Фронтенд на Vite

Добавьте `threadly()` в список плагинов. Если в `package.json` нет `"type": "module"`, назовите конфигурацию `vite.config.mts`.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

## Бэкенд на esbuild

Для Node.js 24 укажите формат ESM и каталог вывода. Тогда esbuild положит воркер рядом с основным модулем. Пакет `@threadlyjs/core` понадобится при запуске.

```js title="build.mjs"
import { build } from 'esbuild'
import threadly from '@threadlyjs/unplugin/esbuild'

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  external: ['@threadlyjs/core'],
  plugins: [threadly()],
})
```

## Запуск задачи в воркере

Сохраните код в `src/main.ts`. При сборке плагин вынесет функцию в модуль воркера. Воркер сам перебирает номера, поэтому между потоками передаются только запрос и число совпадений.

```ts title="main.ts"
import { shutdown, thread } from '@threadlyjs/core'

const countOrders = thread((query: string) => {
  let matches = 0

  for (let id = 1; id <= 1_000_000; id++) {
    if (String(id).includes(query)) matches++
  }

  return matches
})

try {
  console.log(await countOrders('777')) // 3700
} finally {
  await shutdown()
}
```

- **Vite** — Запустите сервер разработки и откройте консоль браузера. При публикации сайта включите в сборку все файлы воркера.
- **esbuild** — Выполните `node build.mjs`, затем `node dist/main.mjs`. Разворачивайте весь каталог сборки вместе с зависимостями для запуска.

В обоих случаях вы увидите **3700**. Здесь мы завершаем работу после одного поиска. В приложении вызывайте `countOrders` при каждом изменении запроса, а [shutdown()](../api/shutdown.md) — когда пул по умолчанию больше не нужен.

Дальше можно [отменить устаревший запрос](../guide/cancellation.md) или [узнать, как пул распределяет вызовы](concepts.md).
