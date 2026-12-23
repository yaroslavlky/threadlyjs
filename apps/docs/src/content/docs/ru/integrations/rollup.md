---
title: Rollup, Rolldown и esbuild
description: Соберите файл воркера и сохраните путь к нему при развёртывании.
---

Установите `@threadlyjs/core` и `@threadlyjs/unplugin`, как в [быстром старте](../getting-started/quick-start.md). Импортируйте экспорт по умолчанию под именем `threadly` и добавьте `threadly()` в массив `plugins`.

| Сборщик  | Откуда импортировать            | Настройки сборки                           |
| -------- | ------------------------------- | ------------------------------------------ |
| Rollup   | `@threadlyjs/unplugin/rollup`   | `output.format: 'es'` и `output.dir`       |
| Rolldown | `@threadlyjs/unplugin/rolldown` | `output.format: 'es'` и `output.dir`       |
| esbuild  | `@threadlyjs/unplugin/esbuild`  | `bundle: true`, `format: 'esm'` и `outdir` |

## Пути к файлам

Хост определяет URL воркера относительно собственного модуля. Разворачивайте каталог сборки целиком со всеми зависимостями. Готовую конфигурацию для Node.js можно найти в [примере с esbuild](../getting-started/quick-start.md#бэкенд-на-esbuild).
