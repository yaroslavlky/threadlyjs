---
title: 'taskSignal()'
---

Read the cancellation signal for the current task.

```ts
function taskSignal(): AbortSignal
```

Call inside a running task handler and keep the returned signal locally. Pass it to a cancellable operation or check `signal.throwIfAborted()` between chunks that yield to the worker's event loop. Outside a task handler, including inside actor methods, it throws `Error: taskSignal() requires an active worker task`.

An active handler may receive abort after the host's promise has already rejected. A queued task has no signal inside a worker because its handler never starts. See the [cancellation example](../../guide/cancellation/).
