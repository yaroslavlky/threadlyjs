---
title: Memory model
description: What is copied, transferred or shared, and how Threadly publishes consistent snapshots.
---

A worker call always crosses a message boundary. Choose what that message carries according to who will read or write the data after submission.

| Mechanism                   | What crosses the boundary                                                  | What can go wrong                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ordinary argument           | A structured clone of the input                                            | Copying a large array can block the caller long enough to offset the gain from moving the calculation.               |
| `ArrayBuffer` in `transfer` | Ownership of the whole buffer, including bytes outside a typed-array slice | The caller's views detach at submission. A later timeout or shutdown cannot return the bytes.                        |
| Threadly shared handle      | A descriptor for the same `SharedArrayBuffer`                              | Readers and writers can race. A handle needs an explicit rule for every invariant involving more than one operation. |

## Follow one image buffer

If the page must redraw the image, keep the original and let the worker process a copy. If the worker takes over the image, list the backing buffer in `transfer`. To send the processed pixels back without copying, call [transferResult()](../../api/transfer-result/) in the handler.

```mermaid
flowchart TB
  accTitle: Choosing who can use an image after submission
  accDescr: A copy keeps separate data on both sides. A transfer moves ownership to the worker. A shared buffer allows simultaneous access with synchronization.
  A{"Who needs the pixels?"} -->|"Worker only"| T["Transfer ownership"]
  A -->|"Both sides"| B{"Must writes be visible?"}
  B -->|"No"| C["Independent copies"]
  B -->|"Yes"| S["Shared bytes and a lock"]
  T --> D["Host views detach"]
  classDef move fill:#352d19,stroke:#e6bf70,color:#ffe6ad
  class T,D move
```

A ready worker can take a small plain input directly. Queued work needs a private snapshot at submission. When dispatching, the scheduler can transfer buffers from that copy to avoid copying them again. Only an explicit transfer detaches the caller's original buffer.

The core codec preserves aliases within one request. It decodes the captured values and arguments as one graph before splitting them. A shared record carries its format, schema, bounds, record ID and buffer reference. A worker validates that descriptor and constructs local accessors. The object exists separately in each isolate, while its fields address the same bytes. Independently received descriptors cannot be deduplicated just by record ID. In a browser without shared memory support the allocation fails. Message-based progress is a separate choice with different visibility rules. [Pass data](../../guide/data/)

## Atomic fields and compound invariants

`shared()` stores Int32 and boolean fields in aligned four-byte slots. An atomic load or store can protect one value from a torn read. The expression `state.count++` takes a load, a calculation and a store. Both workers can read the same old value and both store the same result.

```mermaid
sequenceDiagram
  accTitle: Two atomic loads and stores can still lose an increment
  accDescr: Each worker reads count equal to zero and writes one, so two increments leave count equal to one. With atomic add, the operations update the slot in a single step and the final count is two.
  participant A as Worker A
  participant C as Shared count slot
  participant B as Worker B
  A->>C: load
  C-->>A: 0
  B->>C: load
  C-->>B: 0
  A->>C: store 1
  B->>C: store 1
  Note over C: Final value is 1
```

[atomic.add()](../../api/atomic/) uses a single atomic read–modify–write on the slot. That handles a hot counter without serializing unrelated fields. For a rule such as `available + reserved === total`, every reader and writer of those fields must take the same [mutex](../../api/synchronization/#mutex). Atomic access to the individual fields and a [watch()](../../api/synchronization/#watch) notification cannot make their combined state consistent.

`fixed()` keeps the same layout approach for bounded arrays, nested records, floating-point fields and text. It can calculate offsets before another worker opens the view. This makes resizing a different operation and leaves reclamation out of the public record API. A mutex uses a shared owner token to avoid releasing someone else's lock. If a worker dies mid-update, confirming death and poisoning that token stops future use of possibly inconsistent data. Poisoning does not reconstruct the protected values.

## Publish one JSON version at a time

`shared.json()` optimizes for a small document changing shape, such as a list of players. An `update()` holds the writer lock from the read through publication. It updates a private draft, encodes it into a bounded UTF-8 slot, stores the length and finally increments the version. The version selects the active slot and is the publication point.

```mermaid
flowchart TB
  accTitle: The JSON version selects the published slot
  accDescr: At version n the reader copies the active slot. The writer fills the other slot and stores its length before publishing version n plus one. The reader accepts its bytes only if its version is still unchanged.
  V["Version n selects slot A"] --> R["Reader copies A"]
  V --> W["Writer fills B and stores byte length"]
  W --> P["Store version n + 1 to publish B"]
  R --> C{"Version still n?"}
  C -->|"Yes"| A["Decode private copy"]
  C -->|"No"| T["Retry with current version"]
```

A reader checks the version after copying. If a later writer could have reused the same bytes during the copy, the changed version forces a retry. Four consecutive conflicts raise an error. On the write path, a callback error or capacity overflow leaves the previous version published. A worker terminated before publication can leave the writer lock held. The last published slot remains readable and can seed a fresh handle after confirmed worker loss. Each publication serializes the whole document, so use integer atomics for frequent counters. [Snapshot API](../../api/shared-json/)

## Why dynamic shared allocation is still research

A worker may hold a handle in the scheduler queue after the published root has been replaced. A generation check catches a reference after a block is reused, but the queued operation still lost its input. The [heap experiment](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks/heap) demonstrated this with a real worker. Dynamic storage needs a rule that keeps queued handles alive and can release them after cancellation or verified worker loss. Reference counts would require balanced handoffs on every one of those paths, while tracing would need a stable root set that includes queues. Fixed layouts and bounded snapshots avoid exposing that unsolved lifetime contract. [Decision record](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/heap/ADR.md)
