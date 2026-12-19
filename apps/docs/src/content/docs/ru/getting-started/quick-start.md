---
title: Быстрый старт со сборщиком
description: Как подключить Threadly к существующему проекту на Vite или esbuild и запустить задачу в воркере.
---

Подключите Threadly к сборщику, который уже используется в проекте. Плагин выносит функцию из `thread()` в отдельный модуль воркера и добавляет ссылку на него в код приложения.

```sh
npm install @threadlyjs/core@next
npm install -D @threadlyjs/unplugin@next
```

## Фронтенд на Vite

Добавьте адаптер в существующий `vite.config.ts` рядом с другими плагинами.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Вставьте пример задачи ниже в клиентскую точку входа, например `src/main.ts`. Запустите привычную команду разработки или сборки. Откройте приложение. В консоли браузера появится `3700`. При развёртывании загружайте файлы воркеров вместе с остальной сборкой сайта.

## Бэкенд на esbuild

Добавьте адаптер в существующую сборку esbuild. Для Node.js 24 выберите ESM и выходной каталог, чтобы сборщик мог выпустить воркер рядом с основным модулем. В этом примере `@threadlyjs/core` остаётся зависимостью времени выполнения.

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

Сохраните задачу как `src/main.ts`. Запустите обычную сборку или выполните `node build.mjs` с этим конфигом. Команда `node dist/main.mjs` выведет `3700`. Развёртывайте выходной каталог целиком вместе с зависимостями времени выполнения. Если у вас Rollup или Rolldown, используйте [соответствующий адаптер](../../integrations/rollup/).

## Запуск задачи в воркере

Воркер сам генерирует идентификаторы заказов. Через границу проходят только строка поиска и число совпадений. Одноразовый пример закрывает пул по умолчанию после результата. В долгоживущем приложении переиспользуйте задачу и вызывайте [shutdown()](../../api/shutdown/) при завершении работы.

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

Для разового скрипта см. [прямой запуск в Node.js без сборщика](../../integrations/node/).
