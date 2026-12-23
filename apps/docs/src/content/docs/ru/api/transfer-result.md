---
title: transferResult()
---

Верните большой буфер без копирования. В этом [модуле воркера](register.md) обработчик инвертирует каждый байт и помечает буфер нового массива для передачи вызывающему коду.

```js title="invert.mjs"
import { register, transferResult } from '@threadlyjs/core'

register({
  'invert@1': (input) => {
    const bytes = Uint8Array.from(input, (value) => 255 - value)
    transferResult(bytes.buffer)
    return bytes
  },
})
```

Сохраните этот файл рядом с `invert.mjs` и запустите в Node.js 24. Исходный массив остаётся на хосте. Воркер передаёт обратно новый массив.

```ts title="pixels.mts"
import { entry, shutdown, thread } from '@threadlyjs/core'

const invert = thread(
  entry<(input: Uint8Array) => Uint8Array>(new URL('./invert.mjs', import.meta.url), 'invert@1'),
)
try {
  const input = Uint8Array.of(10)
  const output = await invert(input)
  console.log(input[0], output[0]) // 10 245
} finally {
  await shutdown()
}
```

## Как это работает

Вызовите функцию внутри задачи перед возвратом результата. Когда воркер отправит ответ, все его представления буфера отсоединятся. Сохраните копию, если данные нужны другой задаче. У [пакета](pool.md) один ответ и один список передачи. Указывайте каждый буфер только один раз. Для передачи в обратную сторону используйте параметр transfer при вызове.

## Техническая справка

| API          | Описание                                                      |
| ------------ | ------------------------------------------------------------- |
| `...buffers` | Различные ArrayBuffer, доступные через возвращаемое значение. |
| `void`       | Помечает буферы для передачи при отправке ответа.             |
| `Error`      | Нет активной задачи воркера.                                  |
| `TypeError`  | Повтор, недоступный или недопустимый буфер в списке.          |

## Типы TypeScript

```ts
function transferResult(...buffers: ArrayBuffer[]): void
```
