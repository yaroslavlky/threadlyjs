---
title: Доступ к DOM и скрипты в браузере
description: Прочитайте данные со страницы в обычной задаче, настройте разрешения и запустите классический скрипт.
---

Обычная задача [thread()](../api/thread.md) может читать данные со страницы, если включить доступ к DOM. Отдельная сессия пригодится для скриптов, которым нужны свои глобальные переменные или работа между вызовами. Обе возможности экспериментальные и требуют [изоляции страницы](../getting-started/requirements.md).

## Как прочитать данные со страницы

В проекте на [Vite](vite.md) с ESM установите пакеты одной версии.

```sh
npm install @threadlyjs/core @threadlyjs/browser
npm install -D @threadlyjs/unplugin
```

Включите доступ на чтение. Vite добавит заголовки изоляции для разработки и предпросмотра. Для опубликованного сайта настройте их на сервере или CDN.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({
  plugins: [threadly({ dom: true, crossOriginIsolation: true })],
})
```

Запустите код в клиентском модуле. В консоли браузера появятся заголовок вкладки и ширина области просмотра.

```ts title="main.ts"
import { shutdown, thread } from '@threadlyjs/core'

const readPage = thread(() => ({
  title: document.title,
  width: window.innerWidth,
}))

try {
  console.log(await readPage())
} finally {
  await shutdown()
}
```

Доступ получают только задачи с функцией внутри `thread()`, которые обращаются к `window` или `document`. Возвращайте простые значения, например заголовок или ширину. Каждую операцию с DOM выполняет страница, а воркер ждёт ответа. Если в цикле нужна ширина окна, прочитайте её один раз до цикла.

Доступ прекращается при завершении задачи, ошибке, отмене или истечении тайм-аута. В пакетном вызове доступ общий для всего пакета. Пул может повторно использовать воркер. Если для каждого вызова нужен новый воркер, используйте `readPage.run([], { isolation: 'dedicated' })`.

## Как выбрать разрешения

| Что нужно сделать                | Настройка                                             | Особенности                                                                                                                                                                           |
| -------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Изменить текст или стили         | `dom: { allowWrites: true }`                          | Можно [изменить заголовок вкладки](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/dom). Через `innerHTML` можно задать простую разметку до переноса дерева на страницу. |
| Следить за изменениями           | `dom: { events: true }`                               | Дождитесь вызова обработчика до выхода из задачи. События, кадры анимации и наблюдатели за DOM, размерами и пересечениями передают снимки асинхронно.                                 |
| Работать с хранилищем или cookie | `dom: { storage: true }` или `dom: { cookies: true }` | Каждый параметр разрешает и чтение, и запись для выбранного ресурса.                                                                                                                  |

Разрешения действуют для **всех задач сборки с автоматическим доступом к DOM**. Чтобы выдать разные права отдельным задачам или акторам, [создайте мост](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser#use-the-dom-in-a-task-or-actor), передайте `bridge.handle` и вызовите `getDom(handle)` в воркере. Доступ сохранится до вызова `bridge.dispose()`.

## Как запустить классический скрипт

По умолчанию воркеры модульные. Классический воркер нужен, если доверенный скрипт обращается к глобальным переменным через `var` или `this` на верхнем уровне. Сохраните пример в `public/tag.js` в проекте Vite.

```js title="tag.js"
var pageTitle = document.title
console.log(window.pageTitle)
```

Скопируйте `classic.js` и `classic-runtime.js` из `node_modules/@threadlyjs/browser/dist/` в `public/threadly/`. Сервер должен отдавать оба файла как JavaScript. Чтобы вывести заголовок вкладки один раз, запустите на странице этот код.

```ts title="session.ts"
import { browserWorker } from '@threadlyjs/browser'

const session = browserWorker(new URL('/threadly/classic.js', location.href), {
  type: 'classic',
  scripts: [new URL('/tag.js', location.href)],
})

try {
  await session.ready
} finally {
  await session.dispose()
}
```

Готовый классический воркер загружает скрипты и принимает перенаправленные вызовы. У него нет обработчика `run()`. Для [сбора аналитики](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/analytics) оставьте сессию открытой, пока она нужна. Если скрипт создаёт другие элементы `script`, укажите точные URL в `dependencies`. Каждый из них можно загрузить в воркере один раз.

**Запускайте только доверенный код.** У воркера остаются собственные сетевые API и хранилища. Разрешения на доступ к странице не изолируют скрипты и их зависимости. Подробности об ограничениях и политиках безопасности есть в [документации пакета](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser).
