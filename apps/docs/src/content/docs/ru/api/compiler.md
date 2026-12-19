---
title: 'Компилятор и адаптеры сборки'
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

`source` содержит исходный текст ESM. `filename` определяет синтаксис разбора и имя исходника в картах. `workerSpecifier` задаёт ссылку на воркер в сгенерированном хост-модуле. `Compilation` содержит код и карты для обоих модулей. Если извлекать нечего, результат равен `null`.

Все параметры по умолчанию выключены. `workerConstructor` оборачивает импорт конструктора в браузерную фабрику. `workerUrl` разрешает URL относительно `import.meta.url`. Используйте его отдельно от режима конструктора. `hotReload` закрывает пул по умолчанию при обновлении модуля HMR. При неверном синтаксисе возможна ошибка разбора `SyntaxError`. При неподдерживаемом извлечении возникает `ThreadlyCompileError`, подкласс `SyntaxError` с полями `filename` и `loc` (строка от единицы, столбец от нуля). В тексте ошибки столбец отсчитывается от единицы.

## Vite и другие адаптеры

```ts
interface ViteOptions {
  crossOriginIsolation?: boolean
}

// Default export from @threadlyjs/unplugin/vite
function threadly(options?: ViteOptions): Plugin
```

`crossOriginIsolation` по умолчанию выключен. Значение true включает заголовки COOP и COEP в dev и preview Vite. В production настройте их на сервере или CDN. Форматы вывода описаны в инструкциях для [Vite](../../integrations/vite/), [Webpack/Rspack](../../integrations/webpack/) и [Rollup/Rolldown/esbuild](../../integrations/rollup/). [Загрузчик и CLI для Node](../../integrations/node/) работают без сборщика.

При генерации кода компилятор использует `bindTask`, `bindActor` и `expose` из core, а для React — `@threadlyjs/react/worker`. Эти вызовы создаёт компилятор. Для собственных модулей используйте [entry()](../entry/) и [register()](../register/).
