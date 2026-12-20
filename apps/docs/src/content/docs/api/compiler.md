---
title: 'Compiler and bundler adapters'
---

Generate a host module and a worker from a single TypeScript source file.

```ts
import { compile } from '@threadlyjs/compiler'

const source = `import { thread } from '@threadlyjs/core'
export const square = thread((n: number) => n * n)`
const output = compile(source, 'main.ts', './worker.mjs', { workerUrl: true })
if (output) console.log(output.code, output.workerCode)
```

## compile()

`source` is ESM source text. `filename` selects parsing syntax and identifies the original source in maps. `workerSpecifier` is the module specifier used by the generated host to reference the worker. `Compilation` returns both sets of code and source maps. If no calls qualify for extraction, the result is `null`.

All flags default to false. `workerConstructor` wraps a constructor import for a browser factory. Use `workerUrl` for a URL relative to `import.meta.url`, independently of the constructor option. Enable `hotReload` to close the default pool on HMR disposal. Invalid syntax can raise a parser `SyntaxError`. Unsupported extraction raises `ThreadlyCompileError`, a `SyntaxError` with `filename` and `loc` (one-based line and zero-based column). The formatted diagnostic shows a one-based column.

## Vite and other adapters

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

`crossOriginIsolation` defaults to false. True adds COOP and COEP to Vite dev and preview responses. Production headers belong to the server or CDN. Use [Vite](../../integrations/vite/), [Webpack/Rspack](../../integrations/webpack/) or [Rollup/Rolldown/esbuild](../../integrations/rollup/) to choose the worker output. The [Node loader and CLI](../../integrations/node/) work independently of bundlers.

The compiler-managed ABI uses `bindTask`, `bindActor` and `expose` from core and `@threadlyjs/react/worker` for extracted React callbacks. Let the compiler generate those calls. For handwritten worker modules use [entry()](../entry/) and [register()](../register/).

## API details

| API                    | Contract                                                      |
| ---------------------- | ------------------------------------------------------------- |
| `source, filename`     | ES module text and its original path for parsing and maps.    |
| `workerSpecifier`      | Worker module path in generated host code.                    |
| `workerConstructor`    | Wrap a browser constructor import. Default false.             |
| `workerUrl`            | Resolve relative to import.meta.url. Default false.           |
| `hotReload`            | Close the default pool on HMR disposal. Default false.        |
| `Compilation`          | Host and worker source with maps, or null if nothing matched. |
| `crossOriginIsolation` | Vite dev and preview headers. Default false.                  |

## TypeScript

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

```ts
interface ViteOptions {
  crossOriginIsolation?: boolean
}

// Default export from @threadlyjs/unplugin/vite
function threadly(options?: ViteOptions): Plugin
```
