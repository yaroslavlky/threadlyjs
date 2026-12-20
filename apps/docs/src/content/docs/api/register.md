---
title: 'register()'
---

Serve a task and actor registry on the parent transport. Call once at startup inside an explicit worker module.

```js title="worker.mjs"
import { register } from '@threadlyjs/core'

register({ 'add@1': (a, b) => a + b })
```

## How it works

`tasks` maps nonempty keys to functions. The second map defaults to empty. Its keys name actor constructors, and `methods` lists the prototype methods exported for each actor. Use the same keys in [entry()](../entry/). The returned function detaches the listener, leaving worker ownership with the host's pool or actor.

Invalid task functions, empty keys or task keys starting with `actor:` throw `TypeError`. Invalid actor methods fail when constructing the remote instance. Use the [two-file example](../../getting-started/registered-workers/).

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
