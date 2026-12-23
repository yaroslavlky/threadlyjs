# @threadlyjs/runtime

The package export selects the worker transport. Use `capabilities()` to inspect host hints, `createTransport(source)` on the host and `parentTransport()` inside the worker. Use file URLs in Node and Bun. A browser can also supply a bundler worker factory.

| Host               | Adapter                        | Local coverage                                                                  |
| ------------------ | ------------------------------ | ------------------------------------------------------------------------------- |
| Node.js 24         | `node:worker_threads`          | Tasks, pools, actors, cancellation and memory                                   |
| Chrome             | Module Web Workers             | Browser builds, CSP, transfers, isolation and shared data                       |
| Firefox and WebKit | Module Web Workers             | Vite production build, CSP, isolated and ordinary pages, shared data and actors |
| Bun 1.3.11         | Node-compatible worker threads | Transport contract                                                              |
| Deno 2.9.9         | Module workers                 | Transport contract and a worker with reads denied                               |

After `pnpm build`, run `node tests/runtimes/contract.mjs`, `bun tests/runtimes/contract.mjs` and `deno run --allow-read tests/runtimes/contract.mjs`. The failure fixture deliberately throws inside a worker. Deno can log the exception even when the expected error reaches the host. Run `deno run --unstable-worker-options --allow-read tests/runtimes/deno-permissions.mjs` for the separate permission check.

A browser cannot reliably report a worker silently closing itself. Use task deadlines for untrusted completion times. Never block the browser main thread. Shared memory requires a secure context and cross-origin isolation.

## Browser worker services

`registerWorkerService(type, receive)` is an experimental browser host API. It routes messages
with the registered `threadly.service.` type before ordinary transport delivery, once per
message even with multiple listeners. A service can receive messages from any worker managed
by this runtime instance. Validate the entire frame and its permissions before acting on it.
The handler receives the message and an `AbortSignal` that fires when its transport terminates.
Use a synchronous handler. A thrown error reaches the transport failure listeners.
Call the returned cleanup function to unregister. Unregistered types pass through as ordinary
messages. The Node transport does not support service registration.

The [browser package](../browser) uses a versioned service to process DOM requests from tasks
and actors while their normal RPC call is active. Only the worker waits for the response.
