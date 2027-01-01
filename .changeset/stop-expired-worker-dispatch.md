---
'@threadlyjs/scheduler': patch
---

Prevent expired calls from posting when a worker becomes ready before the timeout callback runs. Do not start queued calls after the pool's drain timeout, including transfers waiting for a compatible worker.
