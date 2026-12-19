---
title: 'shared.json()'
---

Выделяет память для двух версий JSON-документа и публикует снимки целиком.

```ts
// Property on the callable shared export
const shared: {
  json<T>(initial: T, options?: { capacity?: number }): SharedJson<T>
}

interface SharedJson<T> {
  read(): T
  write(value: T): void
  update(change: (draft: T) => void): void
  watch(changed: (version: number) => void): () => void
}
```

В `initial` и новых снимках допустимы обычные объекты, плотные массивы, строки, логические значения, null и конечные числа, кроме отрицательного нуля. `capacity` задаёт от 1 до 2³¹ − 1 байт UTF-8 **на снимок**, включая знаки JSON и экранирование. По умолчанию 65 536. Доступный объём зависит от среды.

- `read()` разбирает личную копию. Если все четыре попытки пересеклись с записью, метод выбрасывает `Error`.
- `write(value)` заменяет документ. `update(change)` читает, изменяет и публикует снимок под блокировкой. Меняйте черновик синхронно. При исключении, недопустимых данных или переполнении сохраняется предыдущий снимок. Возврат промиса вызывает `TypeError`.
- `watch(changed)` объединяет уведомления о версиях. Возвращённая функция снимает подписку.

Недопустимые данные вызывают `TypeError`, превышение лимита — `RangeError`. При занятой блокировке новый дескриптор сразу выбрасывает ошибку. Воркеры, которым разрешено блокироваться и которым Threadly восстановил дескриптор, могут ждать до секунды. Если завершившийся воркер удерживал блокировку, подтвердите его потерю и создайте новый документ из последнего снимка. См. [модель памяти](../../architecture/memory-model/).

```ts title="shared-json.mts"
import { shared } from '@threadlyjs/core'

const state = shared.json<{ players: string[] }>({ players: [] }, { capacity: 4096 })
state.update((draft) => {
  draft.players.push('Alex')
})
console.log(state.read().players) // ['Alex']
```
