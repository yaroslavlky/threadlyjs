---
title: transferResult()
---

Return a large buffer without copying it. In this [worker module](register.md) the handler inverts each byte, then marks the new array’s buffer for transfer to the caller.

```js title="invert.mjs"
import { register, transferResult } from '@threadlyjs/core'

register({
  'invert@1': (input) => {
    const bytes = Uint8Array.from(input, (value) => 255 - value)
    transferResult(bytes.buffer)
    return bytes
  },
})
```

Run this caller next to `invert.mjs` with Node.js 24. The input stays on the host. The worker transfers the new array back.

```ts title="pixels.mts"
import { entry, shutdown, thread } from '@threadlyjs/core'

const invert = thread(
  entry<(input: Uint8Array) => Uint8Array>(new URL('./invert.mjs', import.meta.url), 'invert@1'),
)
try {
  const input = Uint8Array.of(10)
  const output = await invert(input)
  console.log(input[0], output[0]) // 10 245
} finally {
  await shutdown()
}
```

## How it works

Call inside the task before returning. All worker views of the buffer detach when the reply is posted. Keep a copy if another task needs the data. A [batch](pool.md) has one reply and one transfer list. Register each buffer only once. To move data in the other direction, use the transfer option on the call.

## API details

| API          | Contract                                                    |
| ------------ | ----------------------------------------------------------- |
| `...buffers` | Distinct ArrayBuffers reachable from the returned value.    |
| `void`       | Marks buffers for transfer when the worker posts the reply. |
| `Error`      | No active worker task.                                      |
| `TypeError`  | Duplicate, unreachable or invalid buffer in the list.       |

## TypeScript

```ts
function transferResult(...buffers: ArrayBuffer[]): void
```
