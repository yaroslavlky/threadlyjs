---
'@threadlyjs/scheduler': patch
---

Wait for cancelled local result decoders to release their leases before closing the pool. Check the drain deadline before posting work even if the shutdown timer has not run yet.
