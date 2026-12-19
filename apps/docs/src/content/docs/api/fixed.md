---
title: 'fixed()'
---

**Experimental.** Create a zero-initialized shared record with an immutable layout.

```ts
type ScalarSchema =
  'bool' | 'i32' | 'i64' | 'f32' | 'f64' | { readonly kind: 'utf8'; readonly bytes: number }

type ArraySchema = {
  readonly kind: 'array'
  readonly length: number
  readonly element: FixedSchema | ScalarSchema | ArraySchema
}

type FixedSchema = { readonly [name: string]: FixedSchema | ScalarSchema | ArraySchema }

function fixed<const S extends FixedSchema>(schema: S): Fixed<S>
```

Scalar leaves accept `bool`, `i32`, `i64` (bigint), `f32`, `f64` and bounded UTF-8 text. Records can nest. Arrays expose `length` and zero-based `get(index)`. Arrays of scalar leaves also expose `set(index, value)`. Nested views keep their identity.

Invalid schema nodes or field values raise `TypeError`. Out-of-bounds indices, oversized layouts and text above its byte budget can raise `RangeError`. A concurrent UTF-8 writer can cause `Error`. A worker that dies holding the field's writer lock can strand that field. Numeric loads and stores are atomic individually. Use a [mutex](../synchronization/#mutex) for a compound invariant.

```ts title="fixed.mts"
import { fixed } from '@threadlyjs/core'

const record = fixed({
  label: { kind: 'utf8', bytes: 32 },
  samples: { kind: 'array', element: 'f32', length: 4 },
})
record.label = 'sample'
record.samples.set(0, 0.25)
```
