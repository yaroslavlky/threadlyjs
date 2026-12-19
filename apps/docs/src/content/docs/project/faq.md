---
title: FAQ
description: Common questions about installation, worker performance and browser headers.
---

## Can I install Threadly today?

Yes. Run `npm install @threadlyjs/core@next` and follow the [installation guide](../../getting-started/installation/) for your build tool.

## Will every function work in a worker?

Workers have separate globals and module instances. A function that closes over a DOM node or a mutable local variable cannot move transparently. The compiler rejects unsupported captures.

## Will workers always be faster?

No. Startup, cloning and coordination can cost more than a short calculation. There are no published benchmark results for this project.

## Does sharing require browser headers?

Shared memory generally requires a secure, cross-origin isolated page. Ordinary cloned tasks should work without those extra headers. See [requirements](../../getting-started/requirements/).
