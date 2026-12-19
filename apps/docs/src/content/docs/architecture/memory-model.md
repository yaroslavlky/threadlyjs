---
title: Memory model
---

**Proposed first layout.** Each field occupies an aligned four-byte slot. A header holds the format marker, field count, change version and flags. Booleans use the integer values 0 and 1.

## Reconstructing a view

The sender includes a shared buffer, byte range, schema, version and record ID. The worker validates the range and tags, derives offsets and creates local property accessors. The wrappers can have different JavaScript identities while observing the same bytes.

## Consistency limits

Atomic reads and stores apply to one field at a time. Use an atomic read-modify-write for a contended integer. A version notification can signal a possible change, but cannot guarantee a complete history or a stable snapshot.

Future dynamic collections need lifetime tracking and safe reclamation. The first layout rejects changes to its shape.
