---
title: 'Компилятор и адаптеры сборки'
---

Создайте код хоста и воркера из одного файла TypeScript.

```ts
import { compile } from '@threadlyjs/compiler'

const source = `import { thread } from '@threadlyjs/core'
export const square = thread((n: number) => n * n)`
const output = compile(source, 'main.ts', './worker.mjs', { workerUrl: true })
if (output) console.log(output.code, output.workerCode)
```

## compile()

`source` содержит исходный текст ESM. `filename` определяет синтаксис разбора и имя исходника в картах. `workerSpecifier` задаёт ссылку на воркер в сгенерированном хост-модуле. `Compilation` содержит код и карты для обоих модулей. Если извлекать нечего, результат равен `null`.

Все параметры по умолчанию выключены. `workerConstructor` оборачивает импорт конструктора в браузерную фабрику. `workerUrl` разрешает URL относительно `import.meta.url`. Используйте его отдельно от режима конструктора. `hotReload` закрывает пул по умолчанию при обновлении модуля HMR. При неверном синтаксисе возможна ошибка разбора `SyntaxError`. При неподдерживаемом извлечении возникает `ThreadlyCompileError`, подкласс `SyntaxError` с полями `filename` и `loc` (строка от единицы, столбец от нуля). В тексте ошибки столбец отсчитывается от единицы.

## Vite и другие адаптеры

```ts
import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({ plugins: [threadly()] })
```

`crossOriginIsolation` по умолчанию выключен. Значение true включает заголовки COOP и COEP в dev и preview Vite. В production настройте их на сервере или CDN. Форматы вывода описаны в инструкциях для [Vite](../../integrations/vite/), [Webpack/Rspack](../../integrations/webpack/) и [Rollup/Rolldown/esbuild](../../integrations/rollup/). [Загрузчик и CLI для Node](../../integrations/node/) работают без сборщика.

При генерации кода компилятор использует `bindTask`, `bindActor` и `expose` из core, а для React — `@threadlyjs/react/worker`. Эти вызовы создаёт компилятор. Для собственных модулей используйте [entry()](../entry/) и [register()](../register/).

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
