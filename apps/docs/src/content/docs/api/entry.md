---
title: 'entry()'
---

Use `entry()` to call a worker you wrote yourself. Save the [matching `register()` example](register.md) as `worker.mjs` beside this file. Both files use the key `add@1`.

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

`entry()` creates a frozen reference containing `source` and `key`. It starts no worker. TypeScript uses the signature you provide and cannot check it against the worker implementation.

- In Node.js, pass a module URL.
- In a browser, pass a URL or a zero-argument Worker factory. Reuse the same factory reference so the pool can reuse workers.
- Use a nonempty key that exactly matches the registered task or actor.

Invalid arguments throw `TypeError`. A missing key rejects the invocation with `ThreadlyError: Unknown task: <key>`. Version keys when changing the contract. See the [registered worker tutorial](../getting-started/registered-workers.md).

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
