---
title: Memory model
description: What is copied, transferred or shared, and how Threadly publishes consistent snapshots.
---

Decide who needs the data after you submit a task. That determines whether to copy, transfer or share it.

| Mechanism                   | What crosses the boundary                                                  | What can go wrong                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ordinary argument           | A structured clone of the input                                            | Copying a large array can block the caller long enough to offset the gain from moving the calculation.               |
| `ArrayBuffer` in `transfer` | Ownership of the whole buffer, including bytes outside a typed-array slice | The caller's views detach at submission. A later timeout or shutdown cannot return the bytes.                        |
| Threadly shared handle      | A descriptor for the same `SharedArrayBuffer`                              | Readers and writers can race. A handle needs an explicit rule for every invariant involving more than one operation. |

## Follow one image buffer

If the page must redraw the image, keep the original and let the worker process a copy. If the worker takes over the image, list the backing buffer in `transfer`. To send the processed pixels back without copying, call [transferResult()](../api/transfer-result.md) in the handler.

```mermaid
flowchart TB
  accTitle: Choosing who can use an image after submission
  accDescr: A copy keeps separate data on both sides. A transfer moves ownership to the worker. A shared buffer allows simultaneous access with synchronization.
  A{"Who needs the pixels?"} -->|"Worker only"| T["Transfer ownership"]
  A -->|"Both sides"| B{"Must writes be visible?"}
  B -->|"No"| C["Independent copies"]
  B -->|"Yes"| S["Shared bytes and a lock"]
  T --> D["Host views detach"]
  classDef move fill:#393939,stroke:#bcbcbc,color:#ffffff
  class T,D move
```

A ready worker can take a small plain input directly. Queued work needs a private snapshot at submission. When dispatching, the scheduler can transfer buffers from that copy to avoid copying them again. Only an explicit transfer detaches the caller's original buffer.

Within one request, Threadly decodes arguments and captures together. Two references to one object still point to the same object.

For shared records, the worker validates the format, schema, bounds, ID and buffer. It builds its own view over the same bytes. An ID alone cannot identify records across requests. If the browser lacks shared memory, allocation fails. [Message-based progress](../integrations/react.md) is a separate option.

## Atomic fields and compound invariants

`shared()` reserves four aligned bytes per Int32 or boolean. A read or a write is atomic. `state.count++` does both. If two workers read `0` before either writes, they both store `1` and one increment disappears.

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

Use [atomic.add()](../api/atomic.md) to increment one counter in a single operation. To keep `available + reserved === total`, every reader and writer needs the same [mutex](../api/synchronization.md#mutex). A [watch()](../api/synchronization.md#watch) notification only tells you something changed.

A mutex checks its owner token on release. If the owner dies during an update, confirm the loss and poison the lock to block access. You still need to restore the values yourself.

[fixed()](../api/fixed.md) calculates offsets up front for arrays, nested records, floats and text. Their size stays fixed.

## Publish one JSON version at a time

A list of players can grow and shrink. With `shared.json()`, `update()` locks the document for writing, edits a private draft and encodes it in the inactive UTF-8 slot. It stores the length, then increments the version. Only then can readers see the new list.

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

- **Concurrent writes.** Readers check the version after copying and retry if it changed. Four conflicts in a row raise an error.
- **Failed update.** A thrown exception or capacity overflow leaves the previous version intact.
- **Worker loss.** A worker can leave the writer lock held. Once you confirm it exited, use the last published value to create a fresh document.

Each [update](../api/shared-json.md) serializes the whole document. For a frequently changing counter, use `atomic.add()`.

## Why dynamic shared allocation is still research

In the [heap experiment](https://github.com/yaroslavlky/threadlyjs/tree/main/benchmarks/heap), a queued task lost its input when the block was reused. A generation check detected the stale reference but could not recover the data.

Dynamic allocation needs to keep queued data alive and release it after cancellation or worker loss. The [decision record](https://github.com/yaroslavlky/threadlyjs/blob/main/benchmarks/heap/ADR.md) compares reference counting and tracing.
