# @threadlyjs/browser

Run trusted module workers on cross-origin isolated pages. This package follows the shared Threadly release version. Its browser APIs are experimental.
A worker can read the page title, look up an element and optionally update its text synchronously.
The host remains asynchronous. Event subscriptions, private storage, script imports and page hooks
are separate opt-ins. The package runs only trusted code.

## Installation

Install `@threadlyjs/browser` at the same version as your other Threadly packages. To test a
release candidate locally, install the matching archives from the same build.

```sh
npm install @threadlyjs/browser @threadlyjs/core
npm install -D @threadlyjs/unplugin
```

## Automatic DOM access in thread

Install matching versions of `@threadlyjs/core`, `@threadlyjs/browser` and your Threadly build
adapter. Enable `dom` once for the browser build. With Vite, the isolation option sets headers on
the development and preview servers. Configure COOP and COEP separately on the deployed site.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({
  plugins: [threadly({ dom: true, crossOriginIsolation: true })],
})
```

```ts
// client.ts
import { thread } from '@threadlyjs/core'

const read = thread(() => ({
  title: document.title,
  width: window.innerWidth,
  status: document.getElementById('status')?.textContent,
}))

console.log(await read())
```

Run `pnpm exec vite examples/dom` to try the [viewport example](../../examples/dom). It explicitly
enables writes. Resize the page, then click **Read viewport** to update the output and tab title.

- `dom` defaults to false. With `true`, only inline tasks that use free `window` or `document`
  receive page access. Local names, imports, and TypeScript type references retain their meaning.
  Helpers in other modules do not inherit lexical bindings. Pass them the view if needed.
- The compiler supplies a hidden capture when the task runs. Each submission receives an independent
  grant. One batch shares one grant and element budget. Success, failure, cancellation and timeout
  revoke it. An old view in a reused worker cannot access the next task's page. Return plain data
  from tasks and finish all page work before returning.
- `dom: { allowWrites: true, maxElements: 32 }` allows title and element text changes. `storage`
  and `cookies` are independent opt-ins. These settings apply to **every** automatic DOM task
  in this build. Prefer explicit handles when tasks need different permissions.
- Only the supported subset of `TaskDom` and `DomDocument` is available. The compiler checks
  direct, statically named accesses such as `document.createElement`. TypeScript's built-in DOM
  declarations cover more APIs. Aliases, dynamic keys and nested values still require care.
  Use an explicit handle for registered handlers and actors, and a dedicated session for events.

## Use the DOM in a task or actor

Use `createDomBridge()` on the page and pass its cloneable `handle` as an ordinary argument.
With the Threadly compiler enabled, an inline task can import `getDom` directly.

```ts
import { createDomBridge, getDom, type DomHandle } from '@threadlyjs/browser'
import { shutdown, thread } from '@threadlyjs/core'

const readTitle = thread((handle: DomHandle) => getDom(handle).document.title)
const bridge = createDomBridge()

try {
  console.log(await readTitle(bridge.handle))
} finally {
  bridge.dispose()
  await shutdown()
}
```

The same argument works with `pool.run`, `pool.batch`, `parallel` and actor constructors or
methods. See the [browser integration test](../../tests/browser/primitives.ts). Without the
compiler, import `getDom` in a worker module and register a handler with `register`.

- Call `getDom(handle)` in a worker. It returns a view with `document` and the page APIs below.
  Keep the view for repeated access within the task. The page starts no additional worker.
- Each bridge has its own `allowWrites`, `storage`, `cookies` and `maxElements`. The element
  budget is shared across all users of that bridge. Only trusted workers should receive a
  handle. A task may save or copy it. Returning from a task does not revoke access.
- Call `bridge.dispose()` to revoke every copy, including views saved by actors. Later page
  operations throw. Already completed writes remain. Closing a pool and revoking a bridge
  are independent. In an application, call `shutdown()` only when finished with the default pool.
- The worker gets no global `document` or `window`. Use a dedicated session for persistent
  event subscriptions, tag loading and forwarding. The host requires cross-origin isolation
  in both modes. Keep one matching copy of `@threadlyjs/runtime` on the host.

## Use a dedicated session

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
- Read `window.innerWidth`, `window.innerHeight` and `window.devicePixelRatio` from the page.
  `document.location` shares the same read-only view as `window.location`.
- Read live `window.location` fields (href, origin, protocol, host, hostname, port, pathname,
  search, hash), `navigator.language`, `navigator.userAgent` and `screen.width` / `screen.height`
  through the supplied window. URLs may contain private data.
- `storage: true` permits `length`, `key`, `getItem`, `setItem`, `removeItem` and `clear` on
  both `window.localStorage` and `window.sessionStorage`. Clearing affects the entire selected
  area. `cookies: true` separately enables reading and assigning `document.cookie`.
- `events: true` enables `addEventListener` and `removeEventListener` on the worker's window
  and document for click, visibilitychange, load and pagehide. Each target and type supports
  up to 64 callbacks. The worker receives frozen snapshots asynchronously. Events are passive
  and cannot be cancelled. Each new callback requires one host round trip and receives only
  future events. If a listener throws, the remaining listeners still run before the error
  propagates. An uncaught worker error closes the session.

### Ordering and cleanup

The page installs `forward` hooks synchronously. Existing `gtag` and `ym` callbacks are never
overwritten. An existing data layer keeps its items and push return value. Only new pushes
are forwarded. A replaced hook, a detached data layer or a push borrowed by another array
stops forwarding to the old worker. Each call snapshots cloneable arguments. Top-level arguments objects from a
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
- Read live `document.title`, `URL`, `readyState`, `visibilityState`, `hidden`, `documentElement`,
  `head` and `body`. Look up elements with `querySelector` or `getElementById`, then use
  `tagName`, `getAttribute` and `textContent`. Missing elements and attributes return `null`. The root element
  shares the same identity and limit as a selector result. Host errors preserve their name and
  message. A reference keeps the original node even if detached. A replacement gets a distinct
  identity. Reading `document.scripts` returns a fresh frozen array of live element references.
  The entire array must fit the node and reply limits.
- `allowWrites` defaults to false. Enabling it allows changing the document title and replacing
  the children of **any** selected element via `textContent`. Treat worker code as trusted page code. This is not a security sandbox.
- `maxElements` defaults to 1,024 distinct nodes per session. A new node beyond this limit raises
  `RangeError`. Dispose the session to release retained nodes and stop the worker. Repeated disposal
  is safe. Pending and future calls reject on close.
- `timeoutMs` defaults to 10,000 ms for startup and each submitted call, including time spent
  in the queue. A run's budget includes cloning its input. Expiry closes the session.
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

For ordinary tasks the browser runtime routes a versioned service frame before normal RPC
delivery. The page resolves the opaque token on every request. Revoked handles receive an
error through the same shared reply buffer, so the pool worker can process subsequent jobs.
The host retains no page registrations after disposal. The service stays available to reject
stale requests. The compiler emits browser imports only for inline tasks that use page globals.
Core manages the lifetime of each submission. The scheduler stays independent of DOM APIs.

The document facade only depends on the synchronous request contract. A future synchronous
transport can use the same operations and host registry. An asynchronous transport would require
different calling semantics. Explicit accessors keep the supported API visible and avoid arbitrary
property traversal. Additional transports and validation against real analytics SDKs remain open work.

Run `pnpm exec vitest run tests/browser` after building, with Chrome and Playwright Firefox and WebKit installed.
