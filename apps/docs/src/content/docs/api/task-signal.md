---
title: 'taskSignal()'
---

Read the cancellation signal for the current task. This Node.js worker passes it to a timer.

```js
// worker.mjs
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

## How it works

Call inside a running task handler and keep the returned signal locally. Pass it to a cancellable operation or check `signal.throwIfAborted()` between chunks that yield to the worker's event loop. Outside a task handler, including inside actor methods, it throws `Error: taskSignal() requires an active worker task`.

An active handler may receive abort after the host's promise has already rejected. A queued task has no signal inside a worker because its handler never starts. See the [cancellation example](../../guide/cancellation/).

## API details

| API            | Contract                                              |
| -------------- | ----------------------------------------------------- |
| `taskSignal()` | No arguments. Read inside a running task.             |
| `AbortSignal`  | Local signal for this job. A batch shares one signal. |
| `Error`        | Called outside a task or inside an actor method.      |

## TypeScript

```ts
function taskSignal(): AbortSignal
```
