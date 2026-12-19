---
title: Vite
---

Import the Vite adapter in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import threadly from 'unplugin-threadly/vite'

export default defineConfig({ plugins: [threadly()] })
```

## Development and production

The plugin extracts tasks before TypeScript syntax is stripped. Vite resolves worker assets under the configured base path. Allow same-origin workers in your content security policy. Shared records also require [isolation headers](../../getting-started/requirements/).

## Astro

Register the same adapter in `vite.plugins`. A server-rendered component can import a task definition. Invoke it from the client script after mounting. The Astro test uses a custom element and checks that a development reload runs the updated worker code.
