---
title: 'taskSignal()'
---

Use `taskSignal()` inside a worker to stop an operation when the caller cancels the task. This Node.js handler passes the signal to a timer.

```js
// worker.mjs
import { setTimeout as delay } from 'node:timers/promises'
import { register, taskSignal } from '@threadlyjs/core'

register({
  'pause@1': (ms) => delay(ms, 'done', { signal: taskSignal() }),
})
```

## How it works

For CPU work, split the loop into chunks. Yield to the worker’s event loop between chunks so it can receive the cancellation message, then call `signal.throwIfAborted()`.

Read the signal in the task and keep it locally. Outside a task, including in actor methods, `taskSignal()` throws `Error: taskSignal() requires an active worker task`.

An active handler may receive abort after the host's promise has already rejected. A queued task has no signal inside a worker because its handler never starts. See the [cancellation example](../guide/cancellation.md).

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
