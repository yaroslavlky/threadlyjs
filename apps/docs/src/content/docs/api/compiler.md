---
title: 'Compiler and bundler adapters'
---

## compile()

```ts
interface CompileOptions {
  workerConstructor?: boolean
  workerUrl?: boolean
  hotReload?: boolean
}

interface Compilation {
  code: string
  map: SourceMap
  workerCode: string
  workerMap: SourceMap
}

function compile(
  source: string,
  filename: string,
  workerSpecifier: string,
  options?: CompileOptions,
): Compilation | null
```

`source` is ESM source text. `filename` selects parsing syntax and identifies the original source in maps. `workerSpecifier` is the module specifier used by the generated host to reference the worker. `Compilation` returns both sets of code and source maps. If no calls qualify for extraction, the result is `null`.

All flags default to false. `workerConstructor` wraps a constructor import for a browser factory. Use `workerUrl` for a URL relative to `import.meta.url`, independently of the constructor option. Enable `hotReload` to close the default pool on HMR disposal. Invalid syntax can raise a parser `SyntaxError`. Unsupported extraction raises `ThreadlyCompileError`, a `SyntaxError` with `filename` and `loc` (one-based line and zero-based column). The formatted diagnostic shows a one-based column.

## Vite and other adapters

```ts
interface ViteOptions {
  crossOriginIsolation?: boolean
}

// Default export from @threadlyjs/unplugin/vite
function threadly(options?: ViteOptions): Plugin
```

`crossOriginIsolation` defaults to false. True adds COOP and COEP to Vite dev and preview responses. Production headers belong to the server or CDN. Use [Vite](../../integrations/vite/), [Webpack/Rspack](../../integrations/webpack/) or [Rollup/Rolldown/esbuild](../../integrations/rollup/) to choose the worker output. The [Node loader and CLI](../../integrations/node/) work independently of bundlers.

The compiler-managed ABI uses `bindTask`, `bindActor` and `expose` from core and `@threadlyjs/react/worker` for extracted React callbacks. Let the compiler generate those calls. For handwritten worker modules use [entry()](../entry/) and [register()](../register/).
