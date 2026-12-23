---
title: DOM access and browser scripts
description: Read the page from an ordinary task, choose permissions and run a classic script in its own worker.
---

An ordinary [thread()](../api/thread.md) task can read the page when you enable DOM access. Use a separate session for scripts that need their own globals or stay active between calls. Both features are experimental and require [cross-origin isolation](../getting-started/requirements.md).

## Read the page in a task

In an existing [Vite app](vite.md) configured for ESM, install matching versions of the packages.

```sh
npm install @threadlyjs/core @threadlyjs/browser
npm install -D @threadlyjs/unplugin
```

Enable read access. Vite sets the isolation headers for development and preview. Set them on your server or CDN for production.

```ts title="vite.config.ts"
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({
  plugins: [threadly({ dom: true, crossOriginIsolation: true })],
})
```

Run this once in your client entry. The browser console shows the tab title and viewport width.

```ts title="main.ts"
import { shutdown, thread } from '@threadlyjs/core'

const readPage = thread(() => ({
  title: document.title,
  width: window.innerWidth,
}))

try {
  console.log(await readPage())
} finally {
  await shutdown()
}
```

Only inline tasks that refer to `window` or `document` get a view of the page. Return plain data such as a title or width. The page handles each DOM operation while the worker waits. If a loop only needs the width, read it once before the loop.

Access expires when the job finishes, fails, times out or is cancelled. A batch shares one grant. The pool may reuse the worker afterwards. Use `readPage.run([], { isolation: 'dedicated' })` for a fresh worker on each call.

## Choose permissions

| Goal                        | Setting                                              | What to expect                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Update text or styles       | `dom: { allowWrites: true }`                         | Use `allowWrites` to [change the page title](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/dom). Limited, inert `innerHTML` works only in detached trees. |
| Listen for changes          | `dom: { events: true }`                              | Await callbacks before returning. Events, animation frames and mutation, resize or intersection observers deliver asynchronous snapshots.                                |
| Use page storage or cookies | `dom: { storage: true }` or `dom: { cookies: true }` | Each option grants both read and write access to that resource.                                                                                                          |

These settings apply to **all automatic DOM tasks in the build**. For different permissions per task or actor, create a [bridge](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser#use-the-dom-in-a-task-or-actor), pass `bridge.handle` and call `getDom(handle)` in the worker. The handle stays valid until you call `bridge.dispose()`.

## Run a classic script

Module workers are the default. Choose a classic worker for a trusted script that uses top-level `var` or `this` to share globals. Try this as `public/tag.js` in Vite.

```js title="tag.js"
var pageTitle = document.title
console.log(window.pageTitle)
```

Copy `classic.js` and `classic-runtime.js` from `node_modules/@threadlyjs/browser/dist/` into `public/threadly/`. Serve both as JavaScript. Run this from the page to print the title once.

```ts title="session.ts"
import { browserWorker } from '@threadlyjs/browser'

const session = browserWorker(new URL('/threadly/classic.js', location.href), {
  type: 'classic',
  scripts: [new URL('/tag.js', location.href)],
})

try {
  await session.ready
} finally {
  await session.dispose()
}
```

The packaged classic worker loads scripts and forwards calls. It has no `run()` handler. For a long-lived [analytics integration](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/analytics), keep the session open until the integration stops. If a script creates more script elements, list each exact URL in `dependencies`. Each can load once inside the worker.

**Use trusted scripts only.** The worker retains native network and storage APIs. The page permissions do not sandbox scripts or their imports. Check the [browser package reference](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/browser) for supported operations and security policies.
