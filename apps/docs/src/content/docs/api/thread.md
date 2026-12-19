---
title: 'thread()'
---

Run a registered function in the default pool. With the compiler, pass an inline function to generate the worker module and registration.

```ts
type Callable = (...args: never[]) => unknown
type Task<F extends Callable> = (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>

function thread<F extends Callable>(task: Entry<F> | F): Task<F>
```

`task` is a function expression extracted at build time or a typed [worker entry](../entry/). The returned function takes the same arguments and resolves with the awaited result. The first call creates the pool lazily. Results can arrive out of submission order.

Arguments cross the worker boundary at each call. The compiler snapshots ordinary captures when binding the function. Pass changing values as arguments and see the [data rules](../../guide/data/) for shared handles and unsupported values.

A named recursive function can call itself in the same worker. Scheduling a separate task at each recursive step is outside the transform.

## Errors and cancellation

Calling `thread(fn)` without the transform throws `TypeError` synchronously. A call to the returned function rejects on invalid data, a full queue, a worker exception or worker loss. Worker exceptions are reconstructed as `Error` with the original name and message. To supply an abort signal, deadline or transfer list, use [pool.run()](../pool/) with a registered entry. Use [shutdown()](../shutdown/) to close the default pool.

## Example

The compiler turns the callback below into a worker entry. See the [bundler quick start](../../getting-started/quick-start/) for a runnable project.

```ts
import { shutdown, thread } from '@threadlyjs/core'

const double = thread((value: number) => value * 2)
try {
  console.log(await double(4)) // 8
} finally {
  await shutdown()
}
```
