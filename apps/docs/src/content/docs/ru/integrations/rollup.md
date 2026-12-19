---
title: Rollup, Rolldown и esbuild
description: Как собрать модули воркеров с помощью Rollup, Rolldown или esbuild.
---

Импортируйте `threadly` из `@threadlyjs/unplugin/rollup` или `@threadlyjs/unplugin/rolldown`. Добавьте `threadly()` в список плагинов. Оба адаптера создают отдельный файл воркера. Выберите формат ESM и укажите выходной каталог.

## Пути к файлам

Хост определяет URL файла воркера относительно собственного модуля. Развёртывайте воркер и его зависимости вместе с хостом. Интеграционные тесты запускают собранные модули в воркерах Node.js.

Для esbuild используйте `@threadlyjs/unplugin/esbuild` с параметрами `bundle: true`, `format: 'esm'` и `outdir`. Воркер сохраняется отдельным файлом.

Рабочий конфиг esbuild для Node.js есть в [быстром старте](../../getting-started/quick-start/#бэкенд-на-esbuild).
