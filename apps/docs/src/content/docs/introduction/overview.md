---
title: Overview
---

Threadly runs JavaScript and TypeScript tasks in browser Web Workers and Node.js worker threads. Try the [local examples](../../getting-started/quick-start/) from a checkout.

## When a worker helps

Suppose an image editor needs to process a large photo while its controls stay responsive. It can split the photo into independent tiles, send those tiles to a bounded group of workers and collect the results. A small shared counter could report how many tiles finished.

Starting a worker, copying pixels and coordinating tasks all have a cost. Keeping a short calculation on the calling thread may be faster. The repository benchmarks measure these costs separately.

## Two ways to define work

A registered module gives the runtime a known export to invoke. The compiler also extracts supported inline functions and generates the same registration. Both paths use promises and the same queue.

Read the [architecture overview](../../architecture/overview/) for a task's path through the packages, or check [project status](../status/) before evaluating an example.
