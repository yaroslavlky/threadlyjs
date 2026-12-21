# @threadlyjs/compiler

```sh
npm install @threadlyjs/core
npm install -D @threadlyjs/compiler
```

`compile(source, filename, workerSpecifier, options)` resolves named imports and lexical bindings with Babel. It returns host and worker modules with source maps, or `null` if no eligible calls exist. Use the [bundler adapters](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/unplugin) or the [Node example](https://github.com/yaroslavlky/threadlyjs/tree/main/examples/node).

An inline task may use worker-safe static imports, supported initialized constants and shared handles. Capture snapshots are taken at binding and copied per call. Imports initialize independently in each worker. Keep initialization side effects and dependencies on the host entry out of the worker graph. The compiler rejects ambiguous closures, lexical receivers and unsafe compound updates on recognized shared captures. No string evaluation is required.

Named [React hooks](https://github.com/yaroslavlky/threadlyjs/tree/main/packages/react) keep their calls on the host. The compiler replaces the callback with a worker reference and captures. For `useThreadMemo`, an inline dependency array can explicitly supply props and state by identifier. The generated worker uses `@threadlyjs/react/worker` without importing React.

For Node 24, `node --import @threadlyjs/compiler/register` transforms `*.threadly.ts`, `*.threadly.mts`, `*.threadly.js` and `*.threadly.mjs` at load time. The hook runs in workers too. For deployment prefer `pnpm exec threadly path/to/input.ts`. The CLI writes sibling host and worker ESM files, preserving relative imports. Keep both files together and run the host with `node --enable-source-maps`. Both Node modes use experimental type stripping for erasable TypeScript. Check types separately.

## Browser tasks

Pass `{ dom: true }` to `compile` or the browser bundler adapter and install
[`@threadlyjs/browser`](../browser). The default is off. Only free `window` and `document`
references in inline `thread` callbacks trigger the generated host and worker imports. The
host opens a grant at submission. The worker binds the requested names outside the original
callback so nested scopes and default parameters work normally. Access expires at job completion.

With `dom: true` or `dom: { mode: 'proxy' }`, the worker resolves members dynamically through
the page proxy. Calls such as `document.querySelectorAll('button')` need no compiler support
for individual methods. An options object without a mode also uses the proxy. The page enforces
permissions at runtime. Writes, cookies and storage require separate opt-ins.

Use `dom: { mode: 'facade' }` for the limited API with compile-time checks on direct static
members. Those checks cannot infer an arbitrary computed key or track every alias.
A plain task needs no DOM grant. Node loader and CLI transforms, React hooks and actors keep
the existing capture rules.
