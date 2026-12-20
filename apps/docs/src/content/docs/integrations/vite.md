---
title: Browser with Vite
description: Run a task in the browser with Vite or Astro and configure optional isolation headers.
---

In a Vite project, install `@threadlyjs/core@next` and add `@threadlyjs/unplugin@next` as a development dependency. Start with ordinary tasks in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

The plugin extracts the function passed to `thread()` into a separate module. Start with the order filter below. It uses ordinary worker messages and works without isolation headers.

## Compare the worker interfaces

Run the [three-mode example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/responsiveness) from the Threadly checkout.

```sh
pnpm build
pnpm exec vite examples/responsiveness
```

Open the URL Vite prints. With the default query `777`, all three buttons find 3,700 matching orders. Try typing during a run. The main-thread scan has to finish before the browser can paint again. Both worker versions send just the query and return the same summary. The demo displays time to result and the longest animation-frame gap. See [measurements and methodology](../../guide/performance/).

On the host, Threadly replaces worker construction and message handling with a typed task.

```ts title="main.ts"
import { thread } from '@threadlyjs/core'
import { summarize } from '../react/orders.js'

const filterOrders = thread((query: string) => summarize(query))
const result = await filterOrders('777')
```

Compare that call with a native implementation. The first excerpt runs inside the worker and the second on the page.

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

The full example wraps each reply in a promise, handles worker errors and keeps only one request pending at a time. It terminates the worker when leaving the page. For concurrent native requests, add request IDs and route replies yourself. Open both source files to compare the actual code. [Native worker](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/native.ts) · [Caller and cleanup](https://github.com/yaroslavlky/threadlyjs/blob/main/examples/responsiveness/main.ts)

To recompute automatically and display progress, run the [React version](../react/).

## Development and production

The plugin extracts tasks before TypeScript syntax is stripped. Vite resolves worker assets under the configured base path. Allow same-origin workers in your content security policy. For shared memory, replace `threadly()` with `threadly({ crossOriginIsolation: true })`. This option adds [isolation headers](../../getting-started/requirements/) to the development and preview servers. Omit it for ordinary tasks or [React message mode](../react/#publish-progress).

A static build cannot serve these headers. Set them on your production server or CDN when using shared memory. Check third-party scripts, frames and authentication popups before enabling the policy.

WebKit checks COEP on `304 Not Modified` responses when starting another worker. If the first call succeeds and a parallel load of the same URL fails with `WORKER_FAILED`, inspect `Cross-Origin-Embedder-Policy` on 304 responses. With isolation enabled, the Vite adapter sets headers before cache validation.

## Astro

Register the same adapter in `vite.plugins`. A server-rendered component can import a task definition. Invoke it from the client script after mounting. The Astro test uses a custom element and checks that a development reload runs the updated worker code.
