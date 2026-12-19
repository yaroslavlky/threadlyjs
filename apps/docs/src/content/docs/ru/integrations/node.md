---
title: Node.js
description: Как подключить загрузчик Node.js или собрать отдельные ES-модули для развёртывания.
---

Для [зарегистрированного модуля](../../getting-started/registered-workers/) укажите файловый URL относительно `import.meta.url`. Адаптер Node.js использует `node:worker_threads`. Закрывайте собственные пулы и вызывайте `dispose()` у акторов, когда они больше не нужны.

## Функция внутри thread()

В [первом примере](../../getting-started/quick-start/) загрузчик подключается до запуска программы. Он обрабатывает файлы с окончаниями `.threadly.ts`, `.threadly.mts`, `.threadly.js` и `.threadly.mjs`, в том числе в воркерах.

После сборки репозитория можно запустить демо с загрузчиком или сгенерировать файлы для развёртывания через CLI.

```sh
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec threadly examples/node/demo.threadly.ts
node --enable-source-maps examples/node/demo.threadly.ts.threadly-host.mjs
```

Оставьте файл воркера рядом с файлом хоста. Компилятор для Node.js использует экспериментальное удаление типов. Подходит синтаксис TypeScript, который можно просто удалить без генерации JavaScript. Проверяйте типы отдельно.
