---
title: Overview
---

Threadly is a proposed multithreading library for JavaScript and TypeScript. The first targets are browser Web Workers and Node.js worker threads. Today you can explore the design and run the documentation locally. The library has no executable API yet.

## When a worker helps

Suppose an image editor needs to process a large photo while its controls stay responsive. It can split the photo into independent tiles, send those tiles to a bounded group of workers and collect the results. A small shared counter could report how many tiles finished.

Starting a worker, copying pixels and coordinating tasks all have a cost. Keeping a short calculation on the calling thread may be faster. The benchmark plan separates those costs.

## Two ways to define work

A registered module gives the runtime a known export to invoke. The proposed compiler would also extract supported inline functions and generate the same registration. Both paths use promises and the same queue.

Read the [architecture overview](../../architecture/overview/) for a task's path through the packages, or check [project status](../status/) before evaluating an example.
