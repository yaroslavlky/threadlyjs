---
title: Первая задача в воркере
description: Запустите функцию на TypeScript в воркерах Node.js и получите результаты в порядке вызова.
---

Понадобятся Node.js 24 и пустой каталог. Посчитаем две суммы в воркерах и выведем ответы в порядке вызова.

## Создайте проект с ES-модулями

```sh
npm init -y
npm pkg set type=module
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

## Опишите задачу

Сохраните код в файле `sum.threadly.ts`. По суффиксу `.threadly.ts` [загрузчик Node.js](../../integrations/node/) определяет, какие файлы обрабатывать.

```ts
import { shutdown, thread } from '@threadlyjs/core'

const sum = thread((values: number[]) => {
  return values.reduce((total, value) => total + value, 0)
})

try {
  const results = await Promise.all([sum([3, 5]), sum([10, 20])])
  console.log(results) // [8, 30]
} finally {
  await shutdown()
}
```

```sh
node --import @threadlyjs/compiler/register sum.threadly.ts
```

## Где выполняется код

Компилятор выносит функцию в модуль воркера. Два вызова `sum` отправляют две задачи в пул по умолчанию. Воркер получает копию массива и возвращает число. Даже если вторая задача завершится раньше первой, `Promise.all` поставит `8` на первое место.

Блок `finally` вызывает `shutdown()` даже при ошибке. Если приложение обрабатывает запросы постоянно, оставляйте пул открытым между запросами. В [разборе архитектуры](../../architecture/overview/) можно проследить весь путь одного вызова.

Для пяти чисел копирование и отправка займут больше времени, чем сложение. Для больших серий задач попробуйте [parallel()](../../api/parallel/). Можно также [зарегистрировать модуль](../registered-workers/) и обойтись без компилятора.

## Примеры из репозитория

Установите зависимости в корне репозитория. Соберите пакеты и запустите пример для Node.js или браузера.

```sh
pnpm build
node --import @threadlyjs/compiler/register examples/node/demo.threadly.ts
pnpm exec vite examples/vite
```

Оба примера вычисляют сумму и три числа Фибоначчи, а также обновляют счётчик. Если общая память недоступна, браузерный пример сообщит об этом.
