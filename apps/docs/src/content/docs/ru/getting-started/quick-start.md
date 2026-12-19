---
title: 'Node.js'
---

Вынесите поиск по идентификаторам заказов в воркер. Воркер примет запрос и вернёт число совпадений, а приложение закроет пул при завершении.

Создайте каталог для примера, используйте Node.js 24 и установите среду выполнения и компилятор.

```sh
npm init -y
npm pkg set type=module
npm install @threadlyjs/core@next
npm install -D @threadlyjs/compiler@next
```

Сохраните код как `orders.threadly.ts`. Загрузчик преобразует файлы с суффиксом `.threadly.ts`. Воркер сам генерирует идентификаторы. Через границу проходят только запрос и число совпадений.

```ts title="orders.threadly.ts"
import { shutdown, thread } from '@threadlyjs/core'

const countOrders = thread((query: string) => {
  let matches = 0

  for (let id = 1; id <= 1_000_000; id++) {
    if (String(id).includes(query)) matches++
  }

  return matches
})

try {
  console.log(await countOrders('777')) // 3700
} finally {
  await shutdown()
}
```

```sh
node --import @threadlyjs/compiler/register orders.threadly.ts
```

Первый вызов запускает воркер. Следующие вызовы могут его переиспользовать. В сервисе держите пул открытым и [закрывайте при завершении](../../api/shutdown/). Для развёртывания см. [предварительную компиляцию](../../integrations/node/). Если среда сообщает, что встроенной задаче нужен компилятор, проверьте имя файла и аргумент загрузчика.
