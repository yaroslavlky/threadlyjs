---
title: FAQ
---

## Can I install Threadly today?

This repository has no library release. The npm package currently using that name is unrelated. You can [run the documentation locally](../../getting-started/installation/).

## Will every function work in a worker?

Workers have separate globals and module instances. A function that closes over a DOM node or a mutable local variable cannot move transparently. The proposed compiler would reject unsupported captures.

## Will workers always be faster?

No. Startup, cloning and coordination can cost more than a short calculation. There are no published benchmark results for this project.

## Does sharing require browser headers?

Shared memory generally requires a secure, cross-origin isolated page. Ordinary cloned tasks should work without those extra headers. See [requirements](../../getting-started/requirements/).
