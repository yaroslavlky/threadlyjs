---
'@threadlyjs/scheduler': patch
---

Ignore late cancellations for completed requests so the next call can reuse the worker. Start a fresh recovery budget when a slot switches worker sources.
