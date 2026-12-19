---
title: Vite
---

**Planned first bundler integration.** The Vite adapter would use Unplugin to find eligible source modules and run the [compiler pipeline](../../architecture/compiler-pipeline/) before TypeScript syntax is stripped.

## Development and production

During development, a changed dependency must invalidate its worker entry and retire workers running the old revision. Production builds must emit worker chunks with URLs that respect the configured base path.

A release candidate needs tests for both modes, restrictive script policies and server-side rendering that imports a module without starting a browser worker.
