---
title: Webpack
---

**Planned after the MVP.** Webpack can recognize workers constructed from static module URLs. The integration needs to preserve a URL expression the bundler can analyze when the source task moves into a generated module.

## Compatibility checks

Test a production app served from a nested public path. Confirm the worker chunk loads from that path, then edit an imported dependency during watch mode and verify that the next call uses the updated code. Rspack requires its own fixture.
