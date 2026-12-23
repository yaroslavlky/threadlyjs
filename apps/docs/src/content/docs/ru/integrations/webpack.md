---
title: Webpack и Rspack
description: Подключите плагин для браузера и настройте путь к файлам воркеров.
---

Установите `@threadlyjs/core` и `@threadlyjs/unplugin`, как в [быстром старте](../getting-started/quick-start.md). Импортируйте `threadly` по умолчанию из адаптера для своего сборщика.

- **Webpack 5** — `@threadlyjs/unplugin/webpack`
- **Rspack 2** — `@threadlyjs/unplugin/rspack`

Добавьте `threadly()` в массив `plugins` и выберите целевую среду `web`. Для исходников на TypeScript оставьте включённым соответствующий загрузчик.

## Адреса воркеров

Сборщик распознаёт конструктор воркера и создаёт отдельный файл. Если у воркеров другой базовый путь, задайте `output.workerPublicPath`. При ошибке запуска после публикации проверьте адрес во вкладке Network и убедитесь, что сервер отдаёт по нему JavaScript.
