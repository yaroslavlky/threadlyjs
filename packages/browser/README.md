# @threadlyjs/browser

Run trusted module workers on cross-origin isolated pages. This package follows the shared Threadly release version. Its browser APIs are experimental.
A worker can read the page title, look up an element and optionally update its text synchronously.
The host remains asynchronous. Event subscriptions, private storage, script imports and page hooks
are separate opt-ins. The package runs only trusted code.

## Installation

This package joins the next Threadly release. Until its first npm publication, use the workspace
or install the matching browser, runtime and scheduler archives from the same build. After
publication, install `@threadlyjs/browser` at the same version as your other Threadly packages.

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

## Load an analytics module

Run `pnpm exec vite examples/analytics` after building. The [local demo](../../examples/analytics)
records events in worker memory without sending them to an analytics service.

```ts
// main.ts
import { browserWorker } from '@threadlyjs/browser'

const session = browserWorker<void, number>(
  () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  {
    events: true,
    scripts: [new URL('./tag.js?no-inline', import.meta.url)],
    forward: ['gtag'],
  },
)

try {
  const page = window as typeof window & { gtag: (...args: unknown[]) => void }
  page.gtag('event', 'open')

  await session.flush()
  console.log(await session.run())
} finally {
  await session.dispose()
}
```

```ts
// worker.ts
import { serveBrowser } from '@threadlyjs/browser'

serveBrowser((window) => window.dataLayer.length)
```

```js
// tag.js
window.gtag = (...args) => window.dataLayer.push(args)
```

Use a dedicated module worker for each session. The page supplies an ordered list of trusted
entry URLs. HTTPS and same-origin HTTP are accepted. Duplicate URLs and embedded credentials
are rejected. A nonempty list exposes the facade as worker-local `window` and `document`.
The worker imports the modules sequentially using native ESM. Browser CSP, CORS and isolation
policies still apply. The URL checks cover entry modules only. Review their imports and redirects.
There is no code evaluation from strings, automatic fallback or retry.

The facade is a subset of browser APIs. It does not implement script insertion, a full DOM,
or a replacement for the worker's own global object. Test each integration. The fixtures
exercise the calling conventions of `gtag`, `ym` and `dataLayer.push` with local code.
They do not establish compatibility with the production Google Analytics or Yandex Metrica tags.

### Checking vendor scripts

Some SDKs expect the page snippet to define a queue before the SDK loads. Put the queue in a
worker module and list it first in `scripts`, followed by the corresponding SDK URL. Choose the
queue for your integration and enable the matching name in `forward`.

```js
// google-queue.js
window.gtag = function () {
  window.dataLayer.push(arguments)
}
```

```js
// metrica-queue.js
window.ym = function () {
  window.ym.a ??= []
  window.ym.a.push(arguments)
}
window.ym.l = Date.now()
```

For an isolated smoke test, serve a reviewed copy of the SDK from the same origin and block
outgoing requests. Check startup and forwarded calls separately. For example, inspect the
worker's data layer after `gtag('config', ...)` or the registered counters after
`ym(id, 'init', { defer: true })`. Queue entries alone do not prove that the SDK processed
them. Test delivery separately with a test property and the site's actual consent settings.

### Page APIs

- Read the page clock through `window.performance.now()`, `timeOrigin` and
  `timing.navigationStart`. Each access makes a synchronous round trip. The window also exposes
  the worker's own `Date`, `Math`, `isFinite` and `isNaN`.
- Use `window.setTimeout`, `clearTimeout`, `setInterval` and `clearInterval` inside the worker.
  Timers accept functions only and stop when the session terminates.
- Read live `window.location` fields (href, origin, protocol, host, hostname, port, pathname,
  search, hash), `navigator.language`, `navigator.userAgent` and `screen.width` / `screen.height`
  through the supplied window. URLs may contain private data.
- `storage: true` permits `length`, `key`, `getItem`, `setItem`, `removeItem` and `clear` on
  both `window.localStorage` and `window.sessionStorage`. Clearing affects the entire selected
  area. `cookies: true` separately enables reading and assigning `document.cookie`.
- `events: true` enables `addEventListener` and `removeEventListener` on the worker's window
  and document for click, visibilitychange, load and pagehide. Each target and type supports
  up to 64 callbacks. The worker receives frozen snapshots asynchronously. Events are passive
  and cannot be cancelled. Subscriptions apply only to future events.

### Ordering and cleanup

The page installs `forward` hooks synchronously. Existing `gtag` and `ym` callbacks are never
overwritten. An existing data layer keeps its items and push return value. Only new pushes
are forwarded. Each call snapshots cloneable arguments. Top-level arguments objects from a
gtag shim become arrays. A push updates the page array before attempting to forward.

`session.ready` resolves after imports. Up to 64 forwarded calls may be outstanding, including
during startup. Excess calls throw `QUEUE_FULL`. Calls and runs execute in submission order.
`session.flush()` waits for submitted work, without guaranteeing network delivery. A failed
import or forwarding callback closes the session and restores owned hooks. Check `ready`
and `flush()` for errors. Dispose when finished to remove subscriptions and restore hooks.
A user handler error rejects its run and leaves the session available.

## Session contract

- One session owns one worker. Input is snapshotted on submission. A concurrent user run rejects
  with `WORKER_BUSY`. A run waits for preceding forwarded calls.
- `document.title`, `document.documentElement`, `querySelector`, `tagName`, `getAttribute` and
  `textContent` read the live page. Missing elements and attributes return `null`. The root element
  shares the same identity and limit as a selector result. Host errors preserve their name and
  message. A reference keeps the original node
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
property traversal. Additional transports and validation against real analytics SDKs remain open work.

Run `pnpm exec vitest run tests/browser` after building, with Chrome and Playwright Firefox and WebKit installed.
