# @threadlyjs/compiler

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/compiler
```

`compile(source, filename, workerSpecifier, options)` resolves named imports and lexical bindings with Babel. It returns host and worker modules with source maps, or `null` if no eligible calls exist. Use the [bundler adapters](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/unplugin) or the [Node example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/node).

Pass a top-level function to `thread(fn)` or call it from an inline task. The compiler copies reachable function declarations and `const` functions into the worker. Tasks, actor methods and React callbacks can call the same helpers. Their imports and captures follow the rules below. Capture diagnostics point to the source reference and show the dependency chain from the worker API through local helpers to the binding. For a changing value, pass the current data as an argument at invocation instead of closing over it. If the value itself cannot be cloned, read only the fields the worker needs on the host.

An initialized module alias such as `const calculate = sum` works with `thread(calculate)` when the chain ends in an eligible local function. Initialize each alias after its target. Imported identifiers can also denote registered entries. To call an imported function, use `thread(x => imported(x))`.

Standalone `compile()`, the CLI and the Node loader check relative static imports and re-exports against the host file. They cannot see custom resolver mappings. The adapter entry `compileForBundler` from `@threadlyjs/compiler/bundler` returns the same module pair and leaves import and output validation to the bundler. Use it only in an adapter that performs both checks.

A task may use worker-safe static imports, supported initialized constants and shared handles. Ordinary captures are snapshotted at binding and copied per call. A `const state = shared(...)` capture stays live. Use `atomic.add(state, 'count', 1)` for a counter and `await shared.transaction(state, edit)` for related writes. Imports initialize independently in each worker. Keep initialization side effects and dependencies on the host entry out of the worker graph. The compiler rejects ambiguous closures, lexical receivers and unsafe compound updates on recognized shared captures. No string evaluation is required.

Named [React hooks](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/react) keep their calls on the host. The compiler replaces the callback with a worker reference and captures. For `useThreadMemo`, an inline dependency array can explicitly supply props and state by identifier. The generated worker uses `@threadlyjs/react/worker` without importing React.

For Node 24, `node --import @threadlyjs/compiler/register` transforms `*.threadly.ts`, `*.threadly.mts`, `*.threadly.js` and `*.threadly.mjs` at load time. The hook runs in workers too. For deployment prefer `pnpm exec threadly path/to/input.ts`. The CLI writes sibling host and worker ESM files, preserving relative imports. Keep both files together and run the host with `node --enable-source-maps`. Both Node modes use experimental type stripping for erasable TypeScript. Check types separately.

## Browser tasks

Pass `{ dom: true }` to `compile` or the browser bundler adapter and install
[`@threadlyjs/browser`](../browser). The default is off. Only free `window` and `document`
references in `thread` callbacks and their helpers trigger the generated host and worker imports. The
host opens a grant at submission. The worker binds the requested names outside the original
callback so nested scopes and default parameters work normally. Access expires at job completion.

The proxy resolves members dynamically on the page. Calls such as
`document.querySelectorAll('button')` need no compiler support for individual methods.
The page checks each operation at runtime. Writes, events, cookies and storage require separate
opt-ins. For example, `{ dom: { allowWrites: true, maxElements: 32 } }` permits DOM writes
and limits the number of retained page objects per job. Use `dom: { events: true }` to
subscribe to page events, animation frames and observers for the duration of a job.

A plain task needs no DOM grant. Node loader and CLI transforms, React hooks and actors keep
the existing capture rules.
