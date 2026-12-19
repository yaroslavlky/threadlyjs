---
title: Bun and Deno
description: Transport tests and known limits for Bun and Deno workers.
---

The transport suite covers Bun 1.3.11 through its Node-compatible worker API and Deno 2.9.9 through module workers. It checks capabilities, cloning, ownership transfer, failure and termination. Full compiler and application parity remains unverified.

## Host differences

Deno can restrict worker permissions independently. The permissions fixture uses `--unstable-worker-options` to deny reads inside the worker. Bun build hooks are an experiment for Node output. The fixture runs a separate build process for the worker. There is no public Bun bundler adapter.
