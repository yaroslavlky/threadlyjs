---
title: Browser with Vite
description: Run a filter in Vite, compare it with native messages and deploy the worker assets.
---

Install [the two packages](../getting-started/quick-start.md) and add the plugin in `vite.config.ts`. Use `vite.config.mts` if your project does not declare `"type": "module"`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Vite builds the function inside `thread()` as a separate worker module. Ordinary tasks use messages and need no isolation headers.

## Compare the worker interfaces

Run the [three-mode example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/responsiveness) from the Threadly repository root.

```sh
pnpm build
pnpm exec vite examples/responsiveness
```

Open the URL Vite prints. Try typing while each button runs the search. All three find 3,700 orders for `777`. The main-thread search delays the next paint. Both worker versions send just the query and return the same summary. Compare [time to result and frame gaps](../guide/performance.md) separately.

The Threadly version uses the [same filter](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/react/orders.ts) as the React example.

```ts title="main.ts"
import { thread } from '@threadlyjs/core'
import { summarize } from '../react/orders.js'

const filterOrders = thread((query: string) => summarize(query))
const result = await filterOrders('777')
```

With native messages, put the filter in a worker file and listen for its reply on the page.

```ts
// native.ts
import { summarize } from '../react/orders.js'

self.addEventListener('message', (event: MessageEvent<string>) => {
  self.postMessage(summarize(event.data))
})
```

```ts
// main.ts
const worker = new Worker(new URL('./native.ts', import.meta.url), { type: 'module' })

worker.addEventListener('message', ({ data }) => console.log(data), { once: true })
worker.postMessage('777')
```

The [complete caller](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/main.ts) handles errors, allows one pending request and terminates the worker when you leave. Concurrent native requests also need a way to match replies to calls. For live search and progress updates, see [React](react.md).

## Development and production

Deploy the emitted worker files under Vite’s configured base path. Allow same-origin workers in your Content Security Policy.

- For **shared memory**, use `threadly({ crossOriginIsolation: true })`.
- For [**DOM access**](browser.md), also enable `dom` and install `@threadlyjs/browser`.
- For **ordinary tasks** or [React message mode](react.md#publish-progress), keep `threadly()`.

Vite adds [isolation headers](../getting-started/requirements.md) during development and preview. Set them on your production server or CDN. If a second worker fails with `WORKER_FAILED` in WebKit, check for `Cross-Origin-Embedder-Policy` on `304 Not Modified` responses.

## Astro

Register the adapter in `vite.plugins`. A server-rendered component can import the task definition. Invoke the browser task from the client script after mounting.
