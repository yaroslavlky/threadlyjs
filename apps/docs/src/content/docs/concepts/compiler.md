---
title: Compiler
---

**Planned.** A function value cannot be sent through structured clone. Its source text alone also leaves out captured values and imports.

## What can move

The proposed compiler would identify the imported `thread` binding, find free variables and emit a worker module. Supported constants would be copied when binding the function. Shared references would travel as descriptors.

## What stays local

A mutable closure, DOM node or bound method may depend on the caller's environment. Expect a build diagnostic with a source location. An explicit argument or worker-safe module export can make the dependency clear.

See the [compiler pipeline](../../architecture/compiler-pipeline/).
