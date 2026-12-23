---
title: 'Compiler and bundler adapters'
---

Use `compile()` to inspect the host and worker modules or build an adapter. For an application, start with the [bundler plugin](../getting-started/quick-start.md).

```ts
import { compile } from '@threadlyjs/compiler'

const source = `import { thread } from '@threadlyjs/core'
export const square = thread((n: number) => n * n)`
const output = compile(source, 'main.ts', './worker.mjs', { workerUrl: true })
if (output) console.log(output.code, output.workerCode)
```

## compile()

In this example, `output.code` contains the caller and `output.workerCode` contains the calculation. Each has a source map. `compile()` returns `null` if it finds no calls to extract.

The filename determines the parser syntax. Invalid syntax can raise `SyntaxError`. If extraction fails, look for `ThreadlyCompileError`, a `SyntaxError` with `filename` and `loc`. Lines start at 1. Columns start at 0 in `loc` and at 1 in the displayed message.

## Vite and other adapters

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Choose the adapter for your build tool. See [Vite](../integrations/vite.md), [Webpack/Rspack](../integrations/webpack.md), [Rollup/Rolldown/esbuild](../integrations/rollup.md) or the standalone [Node loader and CLI](../integrations/node.md).

In Vite, `crossOriginIsolation: true` adds COOP and COEP headers for development and preview. Set production headers on your server or CDN.

The compiler generates calls to `bindTask`, `bindActor`, `expose` and `@threadlyjs/react/worker`. For handwritten modules, use [entry()](entry.md) and [register()](register.md).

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
