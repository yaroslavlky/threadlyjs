---
title: 'Компилятор и адаптеры сборки'
---

Через `compile()` можно посмотреть код основного модуля и воркера или написать свой адаптер. Для приложения начните с [плагина сборки](../getting-started/quick-start.md).

```ts
import { compile } from '@threadlyjs/compiler'

const source = `import { thread } from '@threadlyjs/core'
export const square = thread((n: number) => n * n)`
const output = compile(source, 'main.ts', './worker.mjs', { workerUrl: true })
if (output) console.log(output.code, output.workerCode)
```

## compile()

В примере `output.code` содержит код вызова, а `output.workerCode` — само вычисление. У каждого модуля есть карта исходного кода. Если извлекать нечего, `compile()` вернёт `null`.

Компилятор выбирает синтаксис по имени файла. Ошибка синтаксиса может вызвать `SyntaxError`. Если функцию не удаётся вынести в воркер, ищите `ThreadlyCompileError` — разновидность `SyntaxError` с полями `filename` и `loc`. Строки нумеруются с 1, столбцы — с 0 в `loc` и с 1 в сообщении.

## Vite и другие адаптеры

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

Выберите адаптер для своей сборки. Доступны [Vite](../integrations/vite.md), [Webpack/Rspack](../integrations/webpack.md), [Rollup/Rolldown/esbuild](../integrations/rollup.md) и [загрузчик Node.js с CLI](../integrations/node.md).

В Vite параметр `crossOriginIsolation: true` добавляет заголовки COOP и COEP для разработки и предпросмотра. Для опубликованного сайта задайте их на сервере или CDN.

Вызовы `bindTask`, `bindActor`, `expose` и функций из `@threadlyjs/react/worker` создаёт компилятор. Если пишете модуль воркера сами, используйте [entry()](entry.md) и [register()](register.md).

## Техническая справка

| API                    | Описание                                                             |
| ---------------------- | -------------------------------------------------------------------- |
| `source, filename`     | Текст ES-модуля и его путь для разбора и карт кода.                  |
| `workerSpecifier`      | Путь к модулю воркера в коде хоста.                                  |
| `workerConstructor`    | Оборачивает импорт конструктора в браузере. По умолчанию false.      |
| `workerUrl`            | Разрешает путь относительно import.meta.url. По умолчанию false.     |
| `hotReload`            | Закрывает пул по умолчанию при замене модуля. По умолчанию false.    |
| `Compilation`          | Код хоста и воркера с картами или null, если подходящих вызовов нет. |
| `crossOriginIsolation` | Заголовки Vite в dev и preview. По умолчанию false.                  |

## Типы TypeScript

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
