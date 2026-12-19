---
title: Compiler pipeline
---

**Proposed design.** The first compiler would use Babel for JavaScript and TypeScript parsing, lexical scope analysis and mapped output.

```ts
const multiplier = 10
const calculate = thread((x: number) => x * multiplier)
```

## Binding analysis

Resolve the actual imported function, including aliases. The parameter `x` belongs to the task. The outer `multiplier` is a free binding. In this example the compiler can prove the constant is initialized when the task is bound.

## Generated modules

The host would bind a registry ID and a snapshot of `multiplier`. The worker module would receive that value and `x` as inputs. Static imports are resolved in the worker's own module graph. Shared records take a different path through a descriptor.

## Diagnostics

Reject ambiguous mutable captures or a lexical receiver with a source span and an explicit alternative. Emit static modules with source maps so worker exceptions can point back to the original function. No dynamic evaluation is required.
