---
title: actor()
description: Как создать экземпляр класса в выделенном воркере и вызывать его методы по очереди.
---

```ts
type Constructor = new (...args: never[]) => object
type Callable = (...args: never[]) => unknown

type Remote<T> = {
  readonly [K in keyof T as T[K] extends Callable ? K & string : never]: T[K] extends (
    ...args: infer Args
  ) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never
} & { dispose(): Promise<void> }

function actor<C extends Constructor>(
  target: C | Entry<C>,
  ...args: ConstructorParameters<C>
): Promise<Remote<InstanceType<C>>>
```

Экспериментальный API. Функция `actor` создаёт экземпляр класса в отдельном воркере и возвращает объект для асинхронного вызова методов.

```ts
import { actor } from '@threadlyjs/core'

class Counter {
  private value = 0
  increment() {
    return ++this.value
  }
}

const counter = await actor(Counter)
try {
  await counter.increment()
} finally {
  await counter.dispose()
}
```

## Вызовы методов

В этом примере класс обрабатывает компилятор. Воркер хранит экземпляр, проверяет имена методов и вызывает их с исходным `this`. Поля напрямую недоступны. Имена `then` и `dispose` зарезервированы.

## Размер очереди и завершение

Актор принимает до 64 вызовов с учётом выполняющегося метода. `dispose()` прекращает приём вызовов и ждёт завершения уже принятых до пяти секунд. Если воркер аварийно завершился, создайте нового актора и восстановите состояние из своих данных. `shutdown()` закрывает только пул задач по умолчанию.

К аргументам конструктора и методов применяются [правила передачи данных](../../guide/data/). Встроенный класс без преобразования вызывает синхронный `TypeError`. Для зарегистрированного класса передайте `entry<typeof Class>(source, key)` со списком методов из [register()](../register/). Переполненная очередь или закрытый экземпляр отклоняют новые вызовы с `Error`. Исключение метода отклоняет его промис. Отмена отдельного вызова отсутствует.
