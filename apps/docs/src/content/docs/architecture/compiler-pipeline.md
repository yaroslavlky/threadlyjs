---
title: Compiler pipeline
description: Inspect the host and worker modules generated from one TypeScript function.
---

The compiler uses Babel for JavaScript and TypeScript parsing, lexical scope analysis and mapped output.

```ts
import { thread } from '@threadlyjs/core'

const multiplier = 10
const calculate = thread((x: number) => x * multiplier)
```

## Binding analysis

Babel resolves the imported function, including aliases. The parameter `x` belongs to the task. The outer `multiplier` is a free binding. In this example the compiler can prove the constant is initialized when the task is bound.

## Generated modules

The host binds a registry ID and a snapshot of `multiplier`. The worker module receives that value and `x` as inputs. Static imports are resolved in the worker's own module graph. Shared records take a different path through a descriptor.

## Diagnostics

The compiler reports the source location of an unsupported capture, such as a mutable local variable or lexical `this`. Source maps connect worker exceptions to the original function. No dynamic evaluation is required.

## Inspect the output

Save the snippet as `scale.ts`, add `console.log(await calculate(4))` and run `npx threadly scale.ts` with `@threadlyjs/compiler` installed. Compare the two files next to the input.

- `scale.ts.threadly-host.mjs` binds the generated key, worker URL and captures. The call site stays here.
- `scale.ts.threadly-worker.mjs` registers the function under that key. The key includes a revision derived from the source.

Run `node --enable-source-maps scale.ts.threadly-host.mjs` to print `40`. Deploy both files from the same build. With [Vite](../../integrations/vite/), the plugin handles the worker URL for you.
