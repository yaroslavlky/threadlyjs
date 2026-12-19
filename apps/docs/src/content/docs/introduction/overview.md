---
title: What is Threadly?
description: When to move JavaScript work off the main thread and how to get started with Threadly.
---

Threadly runs JavaScript and TypeScript tasks in browser Web Workers and Node.js worker threads. You call a function and get a promise. The CPU work runs in a worker while the caller can process input or serve other requests.

## Where to start

- [Run a task in Node.js](../../getting-started/quick-start/) in a new project.
- [Configure Vite](../../integrations/vite/) for a browser app or [update a React view](../../integrations/react/) when a filter changes.
- [Follow a request](../../architecture/overview/) from the caller to the worker and back.

## Why not just use async?

An `async` function still runs its JavaScript on the calling thread. If you sort a large array before the first `await`, the browser waits for the sort before handling the next click. A worker runs the sort on a separate thread. The caller still pays for preparing and sending the array.

## When a worker helps

Suppose an image editor needs to process a large photo while its controls stay responsive. It can split the photo into independent tiles, send those tiles to a bounded group of workers and collect the results. A small shared counter could report how many tiles finished.

Starting a worker, copying pixels and coordinating tasks all have a cost. Keeping a short calculation on the calling thread may be faster. The repository benchmarks measure these costs separately.

## Two ways to define work

A [registered module](../../getting-started/registered-workers/) gives the runtime a named handler to invoke. The compiler also extracts supported inline functions and generates the same registration. Both paths use promises and the same queue.

Check [project status](../status/) for runtime coverage and experimental APIs.
