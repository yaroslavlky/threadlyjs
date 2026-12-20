---
title: 'entry()'
---

Create a reference to a [registered task or actor](../register/).

```ts
type Callable = (...args: never[]) => unknown
type Constructor = new (...args: never[]) => object

function entry<F extends Callable | Constructor>(source: WorkerSource, key: string): Entry<F>
```

Use a module URL on Node.js or a URL or zero-argument Worker factory in browsers. Keep the factory reference stable to let pools reuse workers. `key` is a nonempty string and must match the registry exactly. The result is a frozen `Entry<F>` with `source` and `key`. The generic carries the handler or constructor signature for TypeScript. Creating an entry does not start a worker or compare the supplied type with the worker's implementation.

Invalid arguments throw `TypeError`. A missing key rejects the invocation with `ThreadlyError: Unknown task: <key>`. Version keys when changing the contract. See the [registered worker tutorial](../../getting-started/registered-workers/).
