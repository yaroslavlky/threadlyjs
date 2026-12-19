---
title: Node.js без сборщика
description: Как запустить задачи Threadly напрямую в Node.js или сгенерировать ESM-файлы через CLI.
---

Используйте Node.js 24 в проекте с ESM. Установите компилятор и библиотеку.

```sh
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

## Запуск с загрузчиком

Скопируйте [задачу подсчёта заказов](../../getting-started/quick-start/#запуск-задачи-в-воркере) в файл `orders.threadly.ts` и запустите его. Пример выведет `3700`.

```sh
node --import @threadlyjs/compiler/register orders.threadly.ts
```

Загрузчик преобразует файлы с суффиксами `.threadly.ts`, `.threadly.mts`, `.threadly.js` и `.threadly.mjs`, включая модули, загружаемые в воркерах.

## Генерация файлов через CLI

Используйте CLI, чтобы изучить или развернуть сгенерированные модули. CLI принимает файл с расширением `.ts`, `.mts`, `.js` или `.mjs`.

```sh
npx threadly orders.threadly.ts
node --enable-source-maps orders.threadly.ts.threadly-host.mjs
```

Храните `orders.threadly.ts.threadly-worker.mjs` рядом с основным модулем и сохраняйте пути относительных импортов. Загрузчик и CLI поддерживают стираемый синтаксис TypeScript. Типы проверяйте отдельно.

Если модули воркеров уже написаны, воспользуйтесь [примером с регистрацией](../../getting-started/registered-workers/).
