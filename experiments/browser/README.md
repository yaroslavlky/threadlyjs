# @threadlyjs/browser

Experimental, private workspace package for trusted module workers on cross-origin isolated pages.
A worker can read the page title, look up an element and optionally update its text synchronously.
The host remains asynchronous. The package installs no globals and does not load third-party tags.

## Try it

Run `pnpm build` and `pnpm exec vite examples/browser` at the repository root.
The [Vite example](../../examples/browser) sets COOP to `same-origin` and COEP to `require-corp`.
Use a secure context and configure isolation on the production server too. Check embedded resources
and sign-in popups before enabling these headers. Keep COEP on 304 responses as well.
WebKit checks the header when starting another worker from a cached URL. A missing capability fails explicitly.

```ts
// main.ts
import { browserWorker } from '@threadlyjs/browser'

const session = browserWorker<string, string>(
  () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  { allowWrites: true },
)

try {
  console.log(await session.run('#status'))
} finally {
  await session.dispose()
}
```

```ts
// worker.ts
import { serveBrowser } from '@threadlyjs/browser'

serveBrowser(({ document }, selector: string) => {
  const element = document.querySelector(selector)
  if (!element) throw new Error('Missing element')

  element.textContent = 'Updated by a worker'

  return document.title + ' / ' + element.tagName
})
```

Register one handler per module worker. The host can also pass a worker URL.
The two generic arguments describe input and resolved output. Keep them aligned with the handler.
Only return structured-cloneable data. Element references stay in the worker.

## Session contract

- One session owns one worker. Input is snapshotted on submission. A concurrent call rejects with
  `WORKER_BUSY`. Calls have no queue, replay or automatic fallback.
- `document.title`, `querySelector`, `tagName` and `textContent` read the live page. Missing elements
  return `null`. Host errors preserve their name and message. A reference keeps the original node
  even if detached. A replacement gets a distinct identity.
- `allowWrites` defaults to false. Enabling it allows replacing the children of **any** selected
  element via `textContent`. Treat worker code as trusted page code. This is not a security sandbox.
- `maxElements` defaults to 1,024 distinct nodes per session. A new node beyond this limit raises
  `RangeError`. Dispose the session to release retained nodes and stop the worker. Repeated disposal
  is safe. Pending and future calls reject on close.
- `timeoutMs` defaults to 10,000 ms per run including startup. Expiry closes the session.
  The scheduler also imposes its own 10,000 ms startup limit. Both numeric options accept positive
  integers up to 2³¹ − 1. Each DOM wait is independently bounded to 5,000 ms. A timed-out operation
  can have side effects if the host has already started it. There is no rollback.
- Each JSON reply, including its envelope, fits in 64 KiB of UTF-8 or raises `RangeError`.
  Each DOM access costs a round trip and the page still executes the DOM work.

## Design

The runtime supplies the dedicated transport. Scheduler `Connection` and `serve` handle task calls
and lifecycle. A transport adapter intercepts versioned DOM requests before scheduler validation.
The worker sends an operation and a shared reply buffer, then waits on its first Int32.
The host validates the operation, resolves session-local node IDs and writes the payload before
publishing the byte count and notifying the worker. A timeout retires that buffer so a late reply
cannot satisfy a new request.

The document facade only depends on the synchronous request contract. A future synchronous
transport can use the same operations and host registry. An asynchronous transport would require
different calling semantics. Explicit accessors keep the supported API visible and avoid arbitrary
property traversal. Event forwarding, storage, global emulation and compatibility with unmodified
analytics SDKs remain open work.

Run `pnpm exec vitest run tests/browser` after building, with Chrome and Playwright Firefox and WebKit installed.
