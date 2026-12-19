---
title: Vite
---

Import the Vite adapter in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly({ crossOriginIsolation: true })] })
```

## Development and production

The plugin extracts tasks before TypeScript syntax is stripped. Vite resolves worker assets under the configured base path. Allow same-origin workers in your content security policy. The optional `crossOriginIsolation` setting adds [isolation headers](../../getting-started/requirements/) to the development and preview servers. Omit it for ordinary tasks or [React message mode](../react/#publish-progress).

A static build cannot serve these headers. Set them on your production server or CDN when using shared memory. Check third-party scripts, frames and authentication popups before enabling the policy.

## Astro

Register the same adapter in `vite.plugins`. A server-rendered component can import a task definition. Invoke it from the client script after mounting. The Astro test uses a custom element and checks that a development reload runs the updated worker code.
