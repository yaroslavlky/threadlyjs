---
title: Требования
description: Проверьте поддержку воркеров, изоляцию страницы и заголовки сервера.
---

## Запуск воркеров

Обычным задачам нужны модульные воркеры и структурированное клонирование. В Node.js укажите URL собранного ESM-модуля. В браузере опубликуйте воркер вместе с зависимостями и разрешите его загрузку в Content Security Policy.

## Общая память в браузере

Для [общей памяти](../guide/data.md) и [доступа к DOM](../integrations/browser.md) нужны безопасный контекст, изоляция страницы, `SharedArrayBuffer` и `Atomics`. Настройте на сервере или CDN следующие заголовки ответа.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

При разработке заголовки может выставить [Vite](../integrations/vite.md). Сохраните их и для ответов из кеша, включая `304 Not Modified`. Проверьте всплывающие окна авторизации и встроенные ресурсы. Сторонним скриптам и изображениям могут потребоваться CORS или подходящий заголовок `Cross-Origin-Resource-Policy`.

## Проверка страницы

Выполните код в консоли на опубликованной странице. Все три значения должны быть `true`.

```js
console.table({
  secure: window.isSecureContext,
  isolated: window.crossOriginIsolated,
  buffer: typeof SharedArrayBuffer !== 'undefined',
})
```

Без изоляции по-прежнему можно передавать обычные аргументы и буферы, а также [показывать прогресс в React через сообщения](../integrations/react.md#как-показывать-прогресс).

## capabilities()

Вызовите `capabilities()` из `@threadlyjs/core` в нужном окружении. Функция вернёт признаки `moduleWorkers`, `transferables`, `sharedMemory`, `blocking`, `asyncWait` и оценку параллелизма `parallelism`. Запустите и сам воркер. Только так можно убедиться, что файл доступен и браузер разрешает его загрузку.

## Проверенные среды

В проекте проверяют [Node.js 24](../integrations/node.md), стабильный Chrome, Firefox и WebKit. Для [Bun и Deno](../integrations/other-runtimes.md) проверки ограничены транспортом.

## Основные и экспериментальные API

Начните с задач и пулов. Для работы с общими вложенными данными используйте [shared()](../api/shared.md), для отдельных снимков JSON — [shared.json()](../api/shared-json.md). [Акторы](../api/actor.md), [фиксированные структуры](../api/fixed.md), [каналы и барьеры](../api/synchronization.md), [хуки React](../api/react.md) и [интеграция с браузером](../integrations/browser.md) экспериментальные. Их статус можно узнать в [планах проекта](../project/roadmap.md).
