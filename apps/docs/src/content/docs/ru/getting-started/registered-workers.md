---
title: Воркеры без компилятора
description: Запустите воркер на Node.js с помощью entry() и register() из @threadlyjs/core.
---

Если код воркера уже лежит в отдельном файле, зарегистрируйте обработчик под именем и вызывайте его по этому имени. Для примера на Node.js достаточно `npm install @threadlyjs/core`. Сохраните оба файла в одном каталоге.

## Зарегистрируйте обработчик

В `worker.mjs` вызовите `register` один раз при загрузке модуля.

```js title="worker.mjs"
import { register } from '@threadlyjs/core'

register({
  'sum@1': (values) => values.reduce((total, value) => total + value, 0),
})
```

## Вызовите функцию из основного потока

В `main.mjs` функция `entry` связывает URL воркера с ключом обработчика. Воркер запустится только при первом вызове `sum`.

```js title="main.mjs"
import { entry, shutdown, thread } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const sumEntry = entry(source, 'sum@1')
const sum = thread(sumEntry)

try {
  console.log(await sum([3, 5])) // 8
} finally {
  await shutdown()
}
```

Выполните `node main.mjs`. Воркер сложит 3 и 5, и вы увидите в консоли `8`. При запуске воркер сообщает, какие ключи он знает. Если изменились аргументы или формат результата, смените ключ с обеих сторон. Тогда при несовпадении версий вы получите ошибку `Unknown task` и сразу увидите проблему.

## Укажите тип функции

В TypeScript укажите сигнатуру при создании ссылки. Компилятор проверит аргументы при вызове. Во время выполнения Threadly проверяет ключ, но не может сверить сигнатуру с реализацией.

```ts
const sumEntry = entry<(values: number[]) => number>(source, 'sum@1')
```

Передайте `sumEntry` напрямую в [pool.run](../api/pool.md), чтобы задать тайм-аут, список буферов для передачи или сигнал отмены. При развёртывании сохраните оба файла рядом.
