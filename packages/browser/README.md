# @threadlyjs/browser

Run trusted module and classic workers on cross-origin isolated pages. This package follows the shared Threadly release version. Its browser APIs are experimental.
The DOM proxy supports synchronous reads, method calls and optional DOM writes.
The host remains asynchronous. Enable page events, cookies, storage, script imports and page hooks
separately. Use these APIs only with code you trust to access your page.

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
Without isolation, ordinary tasks still run, but invoking an automatic DOM task rejects rather
than falling back to page access.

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
console.log(await read.run([], { isolation: 'dedicated' }))
```

Run `pnpm exec vite examples/dom` to try the [viewport example](../../examples/dom). It explicitly
enables writes. Resize the page, then click **Read viewport** to update the output and tab title.

- `dom` defaults to false. With `true`, only inline tasks that use free `window` or `document`
  receive page access. Local names, imports, and TypeScript type references retain their meaning.
  Helpers in other modules do not inherit lexical bindings. Pass them the view if needed.
- The compiler supplies a hidden capture when the task runs. Each submission receives an independent
  grant. One batch shares one grant and object budget. Success, failure, cancellation and timeout
  revoke it. An old view in a reused worker cannot access the next task's page. Return plain data
  from tasks and finish all page work before returning.
- The pool can reuse a worker after access ends. Timers, module state and copied values can
  survive a call. Pass `isolation: 'dedicated'` to `task.run`, `pool.run` or `pool.batch` to
  start a fresh worker and retire it after that job. A batch uses one worker for all its calls.
  The worker counts toward the pool size and skips pipelining. Its termination leaves changes
  to the page and shared memory intact.
- `dom: true`, `dom: {}`, `createDomBridge()` and `browserWorker(source)` all use the same proxy.
  The page checks access at runtime. Options apply to **every** automatic DOM task in the
  build. Prefer explicit handles when tasks need different access.

## Dynamic DOM proxy

Enable `dom: { allowWrites: true }` in a trusted browser build to run this task.

```ts
import { thread } from '@threadlyjs/core'

const addButton = thread((label: string) => {
  const button = document.createElement('button')
  button.textContent = label
  button.classList.add('primary')
  button.dataset.source = 'worker'
  button.style.padding = '8px'
  document.body.appendChild(button)

  return {
    width: button.getBoundingClientRect().width,
    display: window.getComputedStyle(button).display,
    labels: Array.from(document.querySelectorAll('button'), (item) => item.textContent),
  }
})

console.log(await addButton('Continue'))
```

The proxy resolves string keys dynamically. The host calls methods on their original receiver.
Within a view, two paths to the same page object yield the same proxy. Live references work
as arguments, including inside arrays and plain option objects. References from another view
are rejected. Indexed collections support iteration and worker-local `forEach` callbacks where
the collection provides them. Return plain data such as a rectangle's width. Keep live
references inside the worker.

Each write completes before the next read. `getBoundingClientRect()` and `getClientRects()`
return snapshots. Reading a snapshot's coordinates adds no further round trips. Call the
method again after a layout change to get fresh measurements.

- The default read grant permits property reads and [known query methods](src/proxy/access.ts).
  Enable `allowWrites` for element creation, attribute and style updates, and tree mutations.
  This permission is broad. Only run code that you trust with page access.
- Use `instanceof` with `window.Node`, `window.Document`, `window.Element`, `window.HTMLElement`
  or `window.HTMLImageElement` to check a live reference from the same view. These checks do
  not emulate full prototypes or static fields. With writes enabled, `new window.Image(w, h)`
  creates a detached page image. The module loader also exposes these names as worker globals
  when absent. A page call such as `window.navigator.sendBeacon('/collect', 'event')` requires
  writes and a supported payload. It uses the page's network policy. A true result indicates
  queuing only.
- The proxy supports synchronous DOM operations. It cannot reproduce the full browser runtime.
  Remote constructors, arbitrary callbacks, cross-frame traversal, live HTML injection and
  promises from page methods are unsupported. The bridge denies known sensitive operations
  such as fullscreen requests before invocation. Other methods or custom getters can have
  side effects before the bridge discovers an unsupported result.
- Worker-local timers, analytics globals and client hints stay in the worker. Enable
  `events: true` explicitly to subscribe to page events in tasks or sessions.
- Native DOM typings describe more than the proxy implements. With WebWorker-only declarations
  the package exposes the narrower types. The page enforces every grant independently of
  worker types and compiler settings.

### Detached HTML

With `allowWrites: true`, a worker can build a detached tree and append it to the page.

```ts
const addRow = thread(() => {
  const box = document.createElement('div')
  box.innerHTML = '<span class="label">Ready</span>'
  const label = box.querySelector('.label')
  document.body.appendChild(box)
  return label === box.firstChild
})
```

Threadly uses the worker build of LinkeDOM for [supported structural elements](src/detached-host.ts),
text nodes and fragments. The page validates the entire tree before creating real nodes.
Markup containing script elements, event attributes, styles, resource URLs or custom elements
cannot cross that boundary. Layout, styles, listeners and operations involving real nodes
can materialize a tree before insertion. After that point, ordinary proxy rules apply and
assigning `innerHTML` throws. Build markup before requesting host-only properties.
Other elements such as images use the existing page path. A write grant still permits
network effects through that path. Only run trusted code.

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
- Each bridge has its own `allowWrites`, `events`, `storage`, `cookies` and `maxElements`. The object
  budget is shared across all users of that bridge. Only trusted workers should receive a
  handle. A task may save or copy it. Returning from a task does not revoke access.
- Call `bridge.dispose()` to revoke every copy, including views saved by actors. Later page
  operations throw. Already completed writes remain. Closing a pool and revoking a bridge
  are independent. In an application, call `shutdown()` only when finished with the default pool.
- The worker gets no global `document` or `window`. An actor can retain a subscribed view
  until its worker terminates or the bridge closes. Use a dedicated session for script loading and forwarding. All bridges require cross-origin isolation.
  Keep one matching copy of `@threadlyjs/runtime` on the host.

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
are rejected. A nonempty list exposes the proxy as worker-local `window` and `document`.
The worker imports the modules sequentially using native ESM. Browser CSP, CORS and isolation
policies still apply. The URL checks cover entry modules only. Review their imports and redirects.
There is no code evaluation from strings, automatic fallback or retry.

### Classic scripts

Module execution remains the default. Choose `type: 'classic'` for scripts that expect top-level
`this`, `var` and global names such as `fbq` to refer to the same worker environment.
Copy **both** package assets `@threadlyjs/browser/classic.js` and
`@threadlyjs/browser/classic-runtime.js` to a shared public directory, preserving their names.
Serve JavaScript MIME types with the same isolation headers as your other workers.

```ts
import { browserWorker } from '@threadlyjs/browser'

const url = (path: string) => new URL(path, document.baseURI)
const session = browserWorker(url('/threadly/classic.js'), {
  type: 'classic',
  scripts: [url('/bootstrap.js'), { src: url('/extension.mjs'), type: 'module' }],
  dependencies: [url('/sdk.js')],
  events: true,
})

try {
  await session.ready
  // Keep the session alive while the page uses the SDK.
  await new Promise((resolve) => window.addEventListener('pagehide', resolve, { once: true }))
} finally {
  await session.dispose()
}
```

The packaged entry registers the private port listener synchronously before importing the
runtime. It supports scripts and forwarding. Calling `run()` rejects because the entry has no
user handler. To provide a handler, bundle a worker calling `serveBrowser()` as a classic
script without static imports. A worker factory must create a worker of the requested type.

A bare script URL inherits the session type. Classic sessions evaluate classic scripts with
`importScripts()` and modules with `import()` in list order. A module session rejects classic
descriptors. Inside a classic session, `window === self === globalThis`. Module scope and strict
mode still apply to ES modules. A virtual `document.currentScript` is set during classic execution.

Virtual script nodes inserted with `appendChild` or `insertBefore` load only external classic
scripts whose resolved URL is listed in `dependencies`. Each URL is usable once. The worker
drains the queue after the current script, with at most 64 pending insertions. Successful
insertions emit `load`. Denied or failed loads emit `error` on the virtual element. A root
script failure rejects `ready`. No script node is inserted into the page. These checks cover
the virtual loader only. Native imports, redirects and worker requests still require browser
policy controls. Use the same origin and credential restrictions as for the entry URLs.

The [offline compatibility probes](../../tests/browser/compatibility) document the tested
vendor operations. The analytics example exercises local `gtag`, `ym` and `dataLayer.push` shims.

### Worker isolation

A session uses a private `MessagePort` for Threadly calls, DOM requests and events. Ordinary
worker `message` listeners installed by an SDK receive no Threadly traffic after setup.
All scripts loaded by one session share its globals, timers and access to the page.
Use separate `browserWorker()` sessions for SDKs that must keep their state separate. Each
session needs its own worker. Only one session at a time can own a given forwarding hook.

The proxy controls access through Threadly. A worker still has its own `globalThis`, network
APIs and origin storage such as IndexedDB. Disabling `cookies` blocks `document.cookie`
through the proxy. The browser can still attach credentials to same-origin requests.
Treat each module and its dependencies as trusted code.

For workers served over HTTP or HTTPS, set the
[Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy)
on the response that serves the worker script. The page's `worker-src` controls where the
worker may load from. The worker's own policy can restrict module imports and connections.
To test same-origin modules with the worker's `fetch()` requests blocked, use this response
header on the worker script.

```http
Content-Security-Policy: script-src 'self'; connect-src 'none'
```

For production analytics, allow the required destinations in the corresponding directives.
Check network activity separately, including requests made by the page.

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
  Use function callbacks. Timers stop when the session terminates.
- Read `window.innerWidth`, `window.innerHeight` and `window.devicePixelRatio` from the page.
  `document.location` shares the same read-only view as `window.location`.
- Read live `window.location` fields (href, origin, protocol, host, hostname, port, pathname,
  search, hash), `navigator.language`, `navigator.onLine`, `navigator.userAgent` and screen dimensions
  through the supplied window. URLs may contain private data.
- `window.fetch` and `window.XMLHttpRequest` run in the worker and resolve relative URLs
  against `document.baseURI`. A prebuilt Request keeps its URL. In a module worker, bare
  `fetch` and `XMLHttpRequest` use the native worker base URL. File, Blob, FormData and
  IndexedDB use worker implementations. The storage grant only controls page Web Storage.
- `storage: true` permits `length`, `key`, `getItem`, `setItem`, `removeItem` and `clear` on
  both `window.localStorage` and `window.sessionStorage`. Clearing affects the entire selected
  area. `cookies: true` separately enables reading and assigning `document.cookie`.
- `events: true` enables `addEventListener` and `removeEventListener` on window, document and
  proxied event targets for [supported events](src/events.ts), including lifecycle, mouse,
  connectivity and scroll events. A snapshot identifies its subscription target by name
  or numeric ID. No past events are replayed. A beforeunload listener can affect the Firefox
  back/forward cache. Delivery during page shutdown is best effort.
  The worker receives events asynchronously and cannot cancel the original browser action.
- With the same grant, use `window.requestAnimationFrame`, `window.MutationObserver`,
  `window.ResizeObserver` and `window.IntersectionObserver`. The bridge returns asynchronous
  snapshots in batches of at most 64 records. It supports observe, disconnect and unobserve
  where applicable. Native prototypes, observer properties and takeRecords are unavailable.
  Each view can have 64 concurrent observer and frame registrations.
- Automatic DOM tasks use `dom: { events: true }`. Await callbacks before returning. Grant
  revocation removes listeners and observers. A batch shares the lifetime of its grant.
  With explicit handles, call removeEventListener or disconnect when done. A bridge supports
  64 concurrently subscribed views. Disposing the bridge or terminating a worker ends its subscriptions.
- A session supports 64 target and type pairs with up to 64 callbacks per pair. Each new
  callback requires one host round trip and receives only future events. If a listener throws,
  the remaining listeners still run before the error propagates. An uncaught worker error
  closes the session.
- At most 64 event messages can await acknowledgement. The worker acknowledges synchronous
  dispatch without waiting for promises returned by listeners. For each scroll target, the
  page sends one event at a time and keeps only the latest pending event. When
  all slots are occupied, the page drops new events of other types.

### Ordering and cleanup

The page installs `forward` hooks synchronously. Existing `gtag` and `ym` callbacks are never
overwritten. An existing data layer keeps its items and push return value. Only new pushes
are forwarded. A replaced hook, a detached data layer or a push borrowed by another array
stops forwarding to the old worker. Each call snapshots cloneable arguments. Top-level arguments objects from a
gtag shim become arrays. A push updates the page array before attempting to forward.

`session.ready` resolves after imports. Up to 64 forwarded calls may be outstanding, including
during startup. Excess calls throw `QUEUE_FULL`. Calls and runs execute in submission order.
`session.flush()` waits for submitted runs and forwarded calls. Event dispatch and network
activity can still be in progress when it resolves. A failed import or forwarding callback
closes the session and restores owned hooks. Check `ready` and `flush()` for errors.
Dispose when finished to remove subscriptions and restore hooks.
A user handler error rejects its run and leaves the session available.

## Session contract

- One session owns one worker. Input is snapshotted on submission. A concurrent user run rejects
  with `WORKER_BUSY`. A run waits for preceding forwarded calls.
- Read live `document.title`, `URL`, `readyState`, `visibilityState`, `hidden`, `documentElement`,
  `head` and `body`. Look up elements with `querySelector` or `getElementById`, then use
  `tagName`, `getAttribute` and `textContent`. Missing elements and attributes return `null`. The root element
  shares the same identity and limit as a selector result. Host errors preserve their name and
  message. A reference keeps the original node even if detached. A replacement gets a distinct
  identity. `document.scripts` is a live collection. Use `Array.from` for a snapshot.
- `allowWrites` defaults to false. Enable it for changes to the document title, element text,
  nested properties and calls to permitted mutating methods.
- `maxElements` defaults to 1,024 retained objects per session, excluding window and document.
  Collections and styles count toward this limit. Rectangle snapshots do not. Exceeding the
  limit raises `RangeError`. In a dedicated session, later DOM calls can release references once the
  worker has garbage-collected their proxies. Event targets stay registered for the session.
  Garbage collection timing varies. Explicit bridges retain references until disposal because
  multiple workers can use a handle.
- Dispose the session to release retained objects and stop the worker. Repeated disposal
  is safe. Pending and future calls reject on close. If cleanup fails, the session still
  attempts to remove the remaining hooks and subscriptions and terminate the worker.
- `timeoutMs` defaults to 10,000 ms for startup and each submitted call, including time spent
  in the queue. A run's budget includes cloning its input. Expiry closes the session.
  The scheduler also imposes its own 10,000 ms startup limit. Both numeric options accept positive
  integers up to 2³¹ − 1. Each DOM wait is independently bounded to 5,000 ms. A timed-out operation
  can have side effects if the host has already started it. There is no rollback.
- Each JSON reply, including its envelope, fits in 64 KiB of UTF-8 or raises `RangeError`.
  Each remote operation costs a round trip and the page still executes the DOM work.

## Design

A private MessagePort carries session messages. Scheduler `Connection` and `serve` handle task calls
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

The proxy caches references and method wrappers within one view. It reads live values from
the page. Disposal drops the registry and releases subscriptions. Only the worker waits
for a reply.

Run `pnpm exec vitest run tests/browser` after building, with Chrome and Playwright Firefox and WebKit installed.
