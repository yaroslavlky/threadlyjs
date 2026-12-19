---
title: Rollup
---

**Planned after the MVP.** The adapter would reuse the compiler and translate its generated entries into Rollup chunks.

## Output checks

The host needs the final emitted worker URL after filename hashing. A production fixture should verify that tree shaking retains registry initialization, removes unused tasks where possible and preserves worker stack locations through source maps. Rolldown parity must be measured independently.
