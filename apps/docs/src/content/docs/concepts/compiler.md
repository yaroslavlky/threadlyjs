---
title: Compiler
description: Which variables can cross a worker boundary and why inline functions need a compiler.
---

A function value cannot be sent through structured clone. Its source text alone also leaves out captured values and imports.

## What can move

The compiler finds the imported `thread` function and checks which variables the callback reads from its outer scope. It then generates a worker module. Supported constants are copied when binding the function. Shared references travel as descriptors.

## What stays local

A mutable closure, DOM node or bound method may depend on the caller's environment. Expect a build diagnostic with a source location. An explicit argument or worker-safe module export can make the dependency clear.

See the [compiler pipeline](../../architecture/compiler-pipeline/).
