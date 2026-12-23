---
title: 'register()'
---

Call `register()` once when your worker starts. The host can then use [entry()](entry.md) to call `add@1` by name.

```js title="worker.mjs"
import { register } from '@threadlyjs/core'

register({ 'add@1': (a, b) => a + b })
```

## How it works

Pass task functions in the first map. The optional second map lists actor constructors and the prototype `methods` callers may use. The returned function removes the listener. The pool or actor still owns the worker.

Invalid task functions, empty keys or task keys starting with `actor:` throw `TypeError`. Invalid actor methods fail when constructing the remote instance. Use the [two-file example](../getting-started/registered-workers.md).

## API details

| API          | Contract                                                                 |
| ------------ | ------------------------------------------------------------------------ |
| `tasks`      | Keys mapped to worker functions. The actor: prefix is reserved.          |
| `actors`     | Optional map of constructors and allowed method names. Empty by default. |
| `() => void` | Unsubscribe from requests. The host owns termination.                    |

## TypeScript

```ts
type Callable = (...args: never[]) => unknown
type Constructor = new (...args: never[]) => object

function register(
  tasks: Record<string, Callable>,
  actors?: Record<string, { ctor: Constructor; methods: readonly string[] }>,
): () => void
```
