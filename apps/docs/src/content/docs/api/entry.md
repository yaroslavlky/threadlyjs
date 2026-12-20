---
title: 'entry()'
---

Create a reference to a [registered task or actor](../register/). Save the [matching handler](../register/) as `worker.mjs` next to this file.

```ts title="entry.mts"
import { entry, thread, shutdown } from '@threadlyjs/core'

const add = entry<(a: number, b: number) => number>(
  new URL('./worker.mjs', import.meta.url),
  'add@1',
)
try {
  console.log(await thread(add)(3, 5)) // 8
} finally {
  await shutdown()
}
```

## How it works

Use a module URL on Node.js or a URL or zero-argument Worker factory in browsers. Keep the factory reference stable to let pools reuse workers. `key` is a nonempty string and must match the registry exactly. The result is a frozen `Entry<F>` with `source` and `key`. The generic carries the handler or constructor signature for TypeScript. Creating an entry does not start a worker or compare the supplied type with the worker's implementation.

Invalid arguments throw `TypeError`. A missing key rejects the invocation with `ThreadlyError: Unknown task: <key>`. Version keys when changing the contract. See the [registered worker tutorial](../../getting-started/registered-workers/).

## API details

| API        | Contract                                                          |
| ---------- | ----------------------------------------------------------------- |
| `source`   | Module URL or, in browsers, a stable worker factory.              |
| `key`      | Nonempty registry name, matched exactly.                          |
| `Entry<F>` | Frozen source and key. F describes the signature at compile time. |

## TypeScript

```ts
type Callable = (...args: never[]) => unknown
type Constructor = new (...args: never[]) => object

function entry<F extends Callable | Constructor>(source: WorkerSource, key: string): Entry<F>
```
