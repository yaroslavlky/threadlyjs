---
title: Установка
description: Выберите пакеты Threadly для Node.js, Vite или React и установите их из npm.
---

## Пакеты альфа-версии

В `package.json` проекта укажите `"type": "module"`. Используйте одну версию всех пакетов `@threadlyjs`. Пакет `threadly` без префикса в npm принадлежит другому проекту.

```sh
npm install @threadlyjs/core@next
```

Для [отдельного модуля воркера](../registered-workers/) достаточно основного пакета. Если хотите писать функцию прямо в `thread()`, выберите одну из двух команд для своей среды.

```sh
# Node.js 24
npm install -D @threadlyjs/compiler@next

# Vite и другие поддерживаемые сборщики
npm install -D @threadlyjs/unplugin@next
```

Для [хуков React](../../integrations/react/) дополнительно установите `@threadlyjs/react@next` и React 18.2 или 19. Дальше можно [запустить задачу в Node.js](../quick-start/) или [подключить плагин в Vite](../../integrations/vite/).

## Локальная документация

Для работы с репозиторием нужны Node.js 24.18.1 или новее и версия pnpm из корневого `package.json`. В корне выполните

```sh
pnpm install --frozen-lockfile
pnpm docs:dev
```

Откройте адрес, который напечатает Astro, и выберите русский язык. Чтобы проверить полнотекстовый поиск, выполните `pnpm docs:build`, затем `pnpm docs:preview`. Pagefind индексирует страницы при сборке.

## Проверка пакетов

Команда `pnpm test` запускает тесты, а `pnpm build` собирает ES-модули и декларации типов. В [первом примере](../quick-start/) есть команды для запуска демо из репозитория.
