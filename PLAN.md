# Threadly engineering plan

**Write JavaScript. Run in parallel.** | Early development | Local phases complete, hosted verification pending

This is the working specification. Only checked tasks describe delivered work. Every API, message, diagram and example below describes a proposal. Before starting a task, read its dependencies and the decision it affects. Keep IDs stable, append new tasks when splitting work, and record proof in the change that checks each box. Update this plan, examples and reference pages together. A local pass cannot establish compatibility across runtimes.

## Project overview

Threadly aims to give JS and TS applications ordinary function calls for CPU work, predictable resource use and explicit data sharing. Target workloads include image tile processing in a browser, CPU-heavy parsing on a server and progress reporting from many independent jobs. A small arithmetic example explains the binding contract. Dispatch overhead can easily dominate that workload.

- **Goals.** Preserve argument and result types, expose asynchronous execution, reuse workers, distinguish copies from ownership transfer and shared bytes, and reject unsupported programs early.
- **Non-goals.** Transparent migration of arbitrary closures, automatic parallelization of loops, distributed execution, sandboxing untrusted code, speeding up ordinary I/O or promising linear scaling. Do not model a remote object as a synchronous local object.
- **Principles.** Start with static ESM entries and one transport contract. Keep the compiler optional. Validate data at boundaries, make work bounded, give resources an owner and require an explicit synchronization operation for compound updates.
- **Constraints.** Workers have separate heaps, module caches, globals and event loops. Functions, prototypes and lexical environments cannot travel through structured clone intact. Hosts differ in isolation, worker resolution, transfer support and blocking rights. Termination can interrupt side effects.
- **Integrated MVP (through Phase 6).** Run a registered export and a restricted extracted function in real browser and Node workers. Reuse a bounded pool. Propagate typed results, errors and cancellation. Share fixed Int32 and boolean records by descriptor, including a compiler-captured reference. Build a Vite app and a Node ESM example with generated modules. Demonstrate ordinary tasks without isolation and explicit failure for unsupported sharing. No actors, heap, auto-atomic syntax or release required.

### Publication boundary

On 2026-12-19 the [npm registry](https://registry.npmjs.org/threadly/latest) returned `threadly@0.0.5` linked to [another project](https://github.com/SpideyZac/Threadly). Do not install it for these examples. No public latest version was returned for `unplugin-threadly` or `@threadly/{core,runtime,memory,compiler}`. The public organization package listing was empty. These observations cannot establish namespace ownership, private package existence or permission to publish. Verify control with the owner before any release. Retain the requested names and private flags. License, scope access and resolution of the name collision require owner decisions.

## Architecture

### Overall package architecture

```mermaid
flowchart LR
  Source[Application source] --> Plugin[unplugin-threadly]
  Plugin --> Compiler[Compiler]
  Compiler --> Host[Host module]
  Compiler --> Entry[Worker module]
  Host --> API[threadly facade]
  API --> Core[Core scheduler and RPC]
  API --> Memory[Memory views]
  API --> Runtime[Runtime adapters]
  Core -->|injected transport| Runtime
  Runtime <-->|messages| Entry
  Entry --> Registry[Worker registry]
  Memory <-->|same bytes| Views[Worker views]
  Entry --> Views
```

### Package dependency graph

Arrows point to intended direct dependencies. Dotted lines indicate emitted imports or type-only edges. Add workspace dependencies only when used.

```mermaid
flowchart TD
  U[unplugin-threadly] --> C["@threadly/compiler"]
  C -. emits .-> T[threadly]
  T --> K["@threadly/core"]
  T --> R["@threadly/runtime"]
  T --> M["@threadly/memory"]
  R -. transport types .-> K
```

Core owns the minimum transport and scheduler contracts. Runtime implements them. The facade selects adapters and supplies argument encoding and memory reconstruction to core. Memory works in a standalone worker with no dependency on RPC or compilation. Compiler output targets an explicitly versioned registration contract in the facade. Parse and bundler packages must stay outside the runtime graph.

### Task execution lifecycle

```mermaid
sequenceDiagram
  participant A as Caller
  participant P as Pool
  participant W as Worker
  A->>P: Submit entry, arguments and deadline
  alt Closed, aborted or full
    P-->>A: Reject before dispatch
  else Accepted
    P->>P: Reserve capacity and snapshot inputs
    P->>W: Run with generation and request ID
    W->>W: Resolve registered ID, decode and await
    alt Success
      W-->>P: Result
      P-->>A: Resolve once
    else Throw, exit or timeout
      P-->>A: Reject once
    end
    P->>P: Release only after response or verified exit
  end
```

### Worker pool lifecycle

```mermaid
stateDiagram-v2
  [*] --> Starting: demand within limit
  Starting --> Idle: protocol ready
  Idle --> Busy: dequeue oldest compatible job
  Busy --> Idle: completion
  Busy --> Stopping: forced cancel
  Idle --> Stopping: drain or idle expiry
  Starting --> Failed: handshake timeout
  Busy --> Failed: exit or protocol fault
  Failed --> Stopping: reject outstanding work
  Stopping --> Dead: detach and terminate
  Dead --> Starting: demand and retry budget
  Dead --> [*]: closed or exhausted
```

### Shared memory architecture

```mermaid
flowchart LR
  Schema[Validated schema] --> D[Descriptor]
  D --> H[Host accessors]
  D -->|clone descriptor| W[Worker accessors]
  H --> A[Atomic Int32 views]
  W --> B[Atomic Int32 views]
  A --> SAB[Shared backing store]
  B --> SAB
  SAB --- Header[Header and change version]
  SAB --- Slots[Aligned field slots]
```

### Compiler transformation pipeline

```mermaid
flowchart LR
  Input[JS or TS] --> Parse[Parse and bind]
  Parse --> Find[Find API bindings]
  Find --> Free[Classify free bindings]
  Free -->|unsafe| Diagnostic[Located diagnostic]
  Free -->|supported| Emit[Extract and map]
  Emit --> Host[Registration and captures]
  Emit --> Worker[ESM exports and registry]
  Host --> Bundle[Bundler adapter]
  Worker --> Bundle
```

### Runtime adapter architecture

```mermaid
flowchart TD
  API[Facade] --> Select[Conditional entry and probes]
  Select --> Browser[Browser adapter]
  Select --> Node[Node adapter]
  Select -. future .-> Other[Bun or Deno]
  Browser --> Web[Module Worker]
  Node --> Threads[node:worker_threads]
  Other --> Native[Host worker API]
  Browser --> Port[Core transport contract]
  Node --> Port
  Port --> Core[Scheduler]
```

### Remote actor communication

```mermaid
sequenceDiagram
  participant H as Host proxy
  participant P as Affinity table
  participant W as Worker mailbox
  H->>P: Construct registered class
  P->>W: Create instance with cloned arguments
  W-->>P: Generation and actor ID
  P-->>H: Bound handle
  H->>P: Invoke method with request ID
  P->>W: Enqueue on owning worker
  W->>W: Await prior call and invoke on instance
  W-->>H: Cloned result or error via RPC
  H->>P: Dispose and stop admission
  P->>W: Drain, release instance and acknowledge
  P->>P: Remove affinity
```

## Technical research

Read the linked primary material before adopting a behavior. Similar syntax can hide different consistency or failure guarantees.

| Source                                                                                                                                            | Useful precedent                                                                        | Threadly decision                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [Comlink](https://github.com/GoogleChromeLabs/comlink#api)                                                                                        | Proxy calls, explicit transfers, proxy release and asynchronous property access         | Restrict actor proxies to registered methods. Keep synchronous field access for shared bytes.                          |
| [threads.js](https://threads.js.org/usage/) and [pools](https://threads.js.org/usage-pool)                                                        | Exposed modules, typed proxies and pooled jobs                                          | Start with explicit modules, add extraction separately. Avoid requiring observables.                                   |
| [Piscina](https://github.com/piscinajs/piscina#api)                                                                                               | Node worker lifecycle, queue limits, cancellation and transfer wrappers                 | Borrow bounded admission and measure idle costs. Put Node-specific controls in the adapter.                            |
| [workerpool](https://github.com/josdejong/workerpool#readme)                                                                                      | Named worker methods and dynamic function dispatch with limited lexical scope           | Register static exports. Reject unresolved captures during compilation.                                                |
| [@bnaya/objectbuffer](https://github.com/Bnaya/objectbuffer#readme)                                                                               | Object wrappers, a buffer heap, disposal and reference counting                         | Evaluate allocation and lifetime costs separately. Fixed schemas avoid heap reclamation in the MVP.                    |
| [SharedObjectsJS](https://github.com/Baldurans/SharedObjectsJS#readme)                                                                            | Batches dirty records under a lock between one producer and one consumer                | Useful for frame snapshots. Threadly needs multiple writers and explicit per-field operations.                         |
| [TC39 Structs](https://github.com/tc39/proposal-structs)                                                                                          | Fixed layout, restrictions on shareable values and synchronization                      | Track language evolution. Do not require proposal syntax or assume race freedom.                                       |
| [ECMAScript shared buffers](https://tc39.es/ecma262/#sec-sharedarraybuffer-objects) and [memory model](https://tc39.es/ecma262/#sec-memory-model) | Distinct wrappers can alias bytes. Conflicting unordered accesses complicate reasoning. | Use fixed-size views and one atomic access discipline per slot. Never mix overlapping ordinary and atomic accesses.    |
| [Atomics](https://tc39.es/ecma262/#sec-atomics-object)                                                                                            | Sequentially consistent read-modify-write, comparison, wait lists and notifications     | Expose the prior value and recheck predicates after waking. Avoid blocking the browser UI.                             |
| [HTML structured data](https://html.spec.whatwg.org/multipage/structured-data.html#safe-passing-of-structured-data)                               | Graph cloning, transfer, detachment and restrictions on shared buffers                  | Use a validated envelope, explicit ownership and separate shared descriptors. Reject functions and unsupported values. |
| [Unplugin](https://unplugin.unjs.io/guide/)                                                                                                       | Common transform, resolution and load hooks across build tools                          | Reuse the compiler. Test worker asset emission, development URLs and invalidation per integration.                     |

## Public API specification

All signatures are sketches, with no exports implemented. TypeScript can infer a callable shape but cannot prove capture safety, cloneability, isolation or arithmetic range. Keep runtime checks.

| Track             | Proposed surface                                                           | Requirement                                                                                             |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Runtime only      | `thread(entry)`, `pool`, `shared`, `atomic`                                | Explicit static registry and arguments. Only memory operations require sharing.                         |
| Compiler assisted | `thread(fn)`, captured `shared` bindings, `actor(Class)`                   | A build step must produce importable definitions. A registered class can later work without extraction. |
| Experimental      | `actor`, `parallel`, `mutex`, `channel`, `watch`, atomic syntax            | Decide cancellation, lifetime and synchronization contracts before stabilization.                       |
| Research          | Dynamic object graphs, automatic transitive extraction, shared collections | Require reclamation and failure protocols. No MVP compatibility promise.                                |

### Calls, pools and cancellation

```ts
type Task<A extends unknown[], R> = (...args: A) => Promise<Awaited<R>>
type Entry<A extends unknown[], R> = { id: string; handlerType?: (...args: A) => R }
type RunOptions = { signal?: AbortSignal; timeoutMs?: number; transfer?: ArrayBuffer[] }
interface Pool {
  run<A extends unknown[], R>(
    entry: Entry<A, R>,
    args: A,
    options?: RunOptions,
  ): Promise<Awaited<R>>
  close(): Promise<void>
}
declare function pool(options?: { size?: number; maxQueue?: number }): Pool
declare function thread<A extends unknown[], R>(entry: Entry<A, R>): Task<A, R>
declare function thread<A extends unknown[], R>(fn: (...args: A) => R): Task<A, R>
```

`Entry` represents a typed manifest handle. Only its ID crosses the wire. Prefer generated types over caller assertions. An explicit ESM registry can bind IDs to exports manually. A missing transform on a function overload must report a setup error before spawning. Do not overload the last business argument with scheduling options.

```ts
// Runtime path. The application supplies a matching worker registry.
const workers = pool({ size: 2, maxQueue: 8 })
try {
  const sum = await workers.run(addEntry, [10, 20], { timeoutMs: 500 })
} finally {
  await workers.close()
}

// Compiler path
const calculate = thread((a: number, b: number) => a + b)
const result = await calculate(10, 20)
const fibonacci = thread(function fib(n: number): number {
  return n <= 1 ? n : fib(n - 1) + fib(n - 2)
})
const results = await Promise.all([fibonacci(40), fibonacci(41), fibonacci(42)])
```

Submission yields a promise, including for synchronous worker errors. Each call schedules one job on a lazily shared pool per compatible registry and runtime. Recursive `fib` calls stay inside that job. Results can arrive out of order. `Promise.all` preserves input order and does not cancel siblings on rejection. No guarantee of simultaneous execution.

### Records and atomics

```ts
type Fields = Record<string, number | boolean>
type Shared<T extends Fields> = { -readonly [K in keyof T]: T[K] extends number ? number : boolean }
type NumericKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T]
declare function shared<T extends Fields>(initial: T): Shared<T>
type Update = <T extends Fields>(state: T, key: NumericKey<T>, value: number) => number
declare const atomic: { add: Update; sub: Update; exchange: Update }

const state = shared({ progress: 0, completed: false })
const task = thread(() => {
  for (let i = 0; i <= 100; i++) state.progress = i
  state.completed = true
})
await task()
console.log(state.progress)
const counts = shared({ counter: 0 })
atomic.add(counts, 'counter', 1)
atomic.sub(counts, 'counter', 1)
atomic.exchange(counts, 'counter', 100)
```

Creating a record is runtime-only. Closing over it requires a transform. The illustrative mapped type widens literals. Refine it with an opaque brand, reject union-valued or optional fields and check provenance and field tags at runtime. Updates return the previous signed Int32. A single assignment is a store. A sequence of assignments is never a transaction.

### Actors and experimental operations

```ts
type Remote<T> = {
  [K in keyof T as T[K] extends (...args: never[]) => unknown ? K : never]: T[K] extends (
    ...args: infer A
  ) => infer R
    ? Task<A, R>
    : never
} & { dispose(): Promise<void> }
declare function actor<A extends unknown[], T>(
  ctor: new (...args: A) => T,
  ...args: A
): Promise<Remote<T>>

class Counter {
  private value = 0
  increment() {
    return ++this.value
  }
}
const counter = await actor(Counter)
try {
  await counter.increment()
} finally {
  await counter.dispose()
}

declare function parallel<T, R>(items: readonly T[], task: Task<[T], R>): Promise<R[]>
declare function mutex(): { lock(signal?: AbortSignal): Promise<() => void> }
declare function channel<T>(capacity: number): {
  send(value: T): Promise<void>
  receive(): Promise<IteratorResult<T>>
  close(): void
}
declare function watch<T extends Fields>(state: T, changed: (version: number) => void): () => void
```

Construct an actor once on its owner worker. Validate method IDs against an explicit prototype allowlist. Reserve `then` to avoid promise assimilation and `dispose` for shutdown. Reject getters, direct fields and arbitrary property paths. Invoke with the instance receiver. Process one call through settlement before starting another, including after exceptions. Reject reentrant self-waits. Disposal rejects new calls and drains accepted ones. Worker loss invalidates all its handles. Never reconstruct state implicitly.

```ts
const values = await parallel([40, 41], fibonacci)
const lock = mutex()
const release = await lock.lock()
try {
  counts.counter = 0
} finally {
  release()
}
const updates = channel<number>(4)
await updates.send(1)
updates.close()
const first = await updates.receive()
const stop = watch(counts, () => console.log(counts.counter))
stop()
```

All participants must use the same lock. Require explicit handle transport for locks and channel endpoints. Bound parallel submissions, preserve order and stop admitting on failure. A full channel waits for space, close rejects pending sends and receivers drain before returning done. Watchers observe possible changes, may coalesce and must unsubscribe. Experiment with cancellation and fairness before exposing these APIs.

## Shared memory design

### Fixed records and descriptor validation

1. Accept a plain record of own enumerable string data properties. Inspect descriptors before reading values. Reject accessors, symbols, reserved keys, unsupported prototypes, empty schemas, floats, negative zero and values outside the signed 32-bit range. Treat objects from the caller as trusted code, since inspecting proxies can run traps.
2. Sort names by UTF-16 code unit order. Infer `i32` or `bool` once from initial values. An explicit schema could later remove ambiguity for numeric widths. Store immutable field metadata locally. Prefer generated property descriptors via `Object.defineProperties` over a generic Proxy for a closed shape. Use a non-extensible, null-prototype wrapper, enumerable accessors and a private WeakMap for provenance. Benchmark against indexed views.
3. Proposed v1 layout in Int32 words uses word 0 for a format marker, word 1 for field count, word 2 for a record change counter and word 3 for reserved flags. Field `i` occupies word `4 + i`. A two-field record takes 24 bytes. Allocate a fixed buffer. Initialize before publishing. Use checked length arithmetic and a size cap before allocation. Reserve 8-byte alignment for future 64-bit slots by rounding offsets up to the field width. Avoid bit packing booleans until contention and masking costs are measured.
4. Send a tagged descriptor containing format version, buffer, byte offset, byte length, record ID and ordered name/tag pairs. Derive offsets again on receipt. Validate the real shared buffer brand, fixed length, alignment, bounds without overflow, unique names, known tags, exact schema, marker and count before making a view. For registered records compare against trusted schema and ID metadata. Reject conflicting rebindings. This is a correctness boundary between cooperating workers. Anyone holding the buffer can modify its bytes.
5. Pass the buffer by structured clone, never in the transfer list. Rebuild views and accessors in the recipient. Intern aliases per decoded graph using the sender's record ID within a session. Different clones may wrap identical bytes in different JS objects. Do not promise cross-message `===`. Avoid strong global wrapper caches. MVP lifetimes follow reachable wrappers, pending messages and buffer GC. Close must drop registry and pending references.

### Ordering, numeric behavior and change tracking

Use `Atomics.load` and `Atomics.store` for every published field access. Encode booleans as exactly 0 or 1. Reject invalid writes before coercion. Integer add, subtract and exchange use native read-modify-write with checked Int32 operands and two's-complement wrap for arithmetic. Reject unknown, boolean and ordinary object targets. Multi-field consistency requires a separate protocol. For example, a single writer can publish progress then set a one-way completion flag. A reader observing completion may then read the final value if no one writes again. Reusing the flag across jobs needs a generation.

**Why `state.counter++` loses updates.** Two workers can each atomically load 7, compute 8 locally and atomically store 8. Both stores succeed. Two `Atomics.add` operations instead observe 7 and 8 and leave 9. Individual sequentially consistent operations do not combine into one operation. Use explicit `atomic.add` in the MVP and issue a diagnostic for risky compound expressions.

An opt-in transform must prove a branded integer field and preserve reference evaluation, short-circuiting, exceptions and result position. Postfix returns the old number. Prefix returns the computed new number. Evaluate receiver and computed key once in source order using hygienic temporaries in the original scope. For example, a postfix argument in `f(state.count++, g())` must supply the old value before `g` runs. Never hoist out of a branch. A wrapping helper could return `(old + 1) | 0` for prefix **only under a documented wrapping expression contract**. Ordinary JS computes 2147483648 at the upper bound and our checked setter would throw. To retain checked behavior, use a compare-exchange retry loop, reject overflow at the observed load and return the successful old or new value. The linearization itself changes concurrent behavior and must be intentional. Leave proxies, coercible keys, arbitrary setters, optional or dynamic targets and side-effecting compound RHS expressions unsupported. Differential-test one-thread evaluation traces, prefix/postfix limits, nested expressions and throws, then stress many writers separately.

After each successful mutation increment a separate atomic version and notify waiters. Subscribe by sampling the version, reading relevant slots, checking again and waiting only while unchanged. Recheck on wake, immediate mismatch, timeout or cancellation. Equality may hide a full wrap. A writer can die between store and notification. This is a coalescing invalidation hint with bounded rechecks, never a transaction, event log or coherent snapshot. Stop must release listeners and pending timers.

### Beyond the MVP

- **Numbers.** Compare a bit-preserving local Float32 conversion plus Int32 atomic slot with a Float64 bit pattern in BigInt64 atomics. Probe support and lock freedom separately. Float arithmetic needs a CAS loop with explicit NaN and signed-zero tests. Alternatively guard a record with one cooperative lock. Never read overlapping live float and integer views concurrently.
- **Strings.** Begin with bounded UTF-8 bytes and a byte length under a lock. Encode before locking, reject overflow without partial writes, copy a stable slice before decoding and specify lone-surrogate handling. Compare immutable append-only string handles for read-heavy workloads.
- **Nested structures and arrays.** Flatten a static acyclic schema to aligned offsets, cache nested views and give fixed arrays a checked length and stride. Reject resize, deletion and push. Out-of-line variable-size children require handles and reclamation.
- **Locking.** CAS an unlocked owner word to a unique owner token. Retry with bounded async waits and predicate checks. Only the owner may release, in `finally`, then notify. Prohibit recursive acquisition, impose a lock order and avoid arbitrary callbacks while locked. Compare FIFO tickets against starvation and cancellation costs. Owner death should poison affected data until explicit recovery. A timeout alone cannot authorize stealing a lock.
- **Heap research.** Compare a bounded bump arena with bulk reset at quiescence against size-class free lists with coalescing under one allocator lock. Use checked aligned block headers, type, length, capacity and generation. Publish fully initialized objects through an atomic handle table. Validate arena ID, slot and generation on every lookup. Handle reuse needs an ABA and generation-wrap policy. Grow arrays by allocating, copying and swapping under a lock. Hold old storage until all readers release it.
- **Lifetime.** Start with explicit roots and retain/release under that lock, including queued messages. Counting cannot collect cycles. Compare stop-the-world tracing from registered roots, epochs for retired blocks and arena disposal. Address stalled readers, worker death, transfer races and allocation failure. Never depend on timely finalizers. Measure fragmentation, peak retained bytes, lock wait and fairness before considering sharding or lock-free allocation.

The proposed `world.players.push({ id: 1, name: 'Alex', x: 100, y: 200 })` depends on dynamic arrays, string storage, reference lifetimes and a publication protocol. `settings.gravity = 9.81` additionally needs Float64 synchronization. Reject this schema in v1.

## Compiler design

### Technology decision

| Candidate                                                                                                                                                         | Strength                                                                                                            | Cost and experiment                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Babel parser](https://babeljs.io/docs/babel-parser), [traverse](https://babeljs.io/docs/babel-traverse) and [generator](https://babeljs.io/docs/babel-generator) | JS/TS syntax, binding identities, reference paths, mutation tracking and source maps in one maintained JS toolchain | No type proof or complete module graph. Benchmark parse, traversal and emission in large Vite builds.                |
| [SWC](https://swc.rs/docs/plugin/ecmascript/getting-started)                                                                                                      | Native transforms, resolver and hygiene support                                                                     | Evaluate Rust/Wasm plugin maintenance, version coupling and binding visibility across the JS boundary.               |
| [Oxc](https://oxc.rs/docs/guide/usage/semantic.html)                                                                                                              | Fast native parser with semantic analysis and symbol information in Rust                                            | Verify JS binding coverage for nested references, edits and mapped emission before moving analysis across languages. |
| [TypeScript compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)                                                                    | Program, checker, aliases and type-aware diagnostics                                                                | Project setup and incremental graph costs for isolated transforms. Types alone cannot identify shared bytes.         |

Start with Babel in the compiler package only. Parse each input once, use binding identity and conservative syntax rules, generate ESM and maps and let the existing pipeline strip TS. Keep a checker experiment for cross-file precision. Compare cold and warm timings, memory, diagnostic quality and executable fixtures on the same corpus before switching. No parser dependency is needed in Phase 0.

### Worked extraction

```ts
import { thread } from 'threadly'
const multiplier = 10
const calculate = thread((x: number) => x * multiplier)
```

Possible generated output, with illustrative internal names and a short ID for readability:

```ts
// Host module
import { bindTask } from 'threadly'
const multiplier = 10
const calculate = bindTask('math:0', { multiplier })

// Separate worker chunk
export function calculateWorker(env: { multiplier: number }, x: number) {
  return x * env.multiplier
}

// Static worker entry
import { register } from 'threadly'
import { calculateWorker } from './math.worker.js'
register('math:0', calculateWorker)
```

Generate a worker factory and matching manifest at build time. IDs derive from normalized project-relative module ID, binding or source location and build revision. Check collisions, use stable sorting and reject mismatched revisions at handshake. Rebuild both sides on changes. No function source strings, `eval` or `new Function`. Avoid a top-level host registration import that starts a worker during SSR or defeats tree shaking.

### Binding and capture rules

1. Run before lowering. Resolve named or aliased imports from the configured package by lexical binding. Ignore shadowed locals and type-only imports. Diagnose unresolved re-exports and dynamic calls instead of guessing. Identify `shared` creation by binding and track direct constant aliases.
2. Walk referenced bindings, including default arguments and nested closures. Keep function locals, parameters and named recursion local. Do not rewrite property names, labels or type positions as variables. Preserve object shorthand keys. Wrap a named function in a factory or invocation scope so recursive calls see its original arguments, without a new environment parameter on each recursion.
3. **Snapshot at binding.** Read approved initialized captures once, left to right, when `thread` executes. Accept primitives and explicitly supported plain cloneable constant data. Clone the capture graph together, preserve aliases and cycles where supported and give each invocation a fresh graph. Later host mutation is invisible. Reject mutable bindings, writes through captured values, unsupported getters, host objects, functions and ambiguous aliases. A `const` binding alone cannot prove immutability. Reject possible temporal-dead-zone reads. Never silently change a live closure to a stale snapshot.
4. **Shared references.** Pass verified top-level shared captures and explicit shared arguments through the descriptor codec. Preserve aliases within a message and reconstruct before calling. Mutations reach other participants. Reject nested shared wrappers in ordinary cloned graphs until a graph codec exists. Do not clone a wrapper via its accessors.
5. **Imports.** Recreate referenced static imports with their local aliases and resolved module locations relative to the generated module. Let the bundler resolve external packages with worker conditions. Imports are worker-local live bindings. Module initialization may run once per worker instance, again after restart. Never re-execute the host module to obtain a capture. Require worker-safe dependencies. Diagnose side-effect-only dependencies that extraction would silently drop, DOM access, dynamic resolution and dependency cycles back to the host. Do not copy arbitrary top-level initializers.
6. Support async functions by awaiting their return and serializing failure. Reject generators, lexical `this` or `arguments`, `super`, private-field captures and bound methods. Later extract whole actor classes or import a class module, preserving constructor effects and method receivers. Use a narrow worker-global allowlist and diagnose unknown free identifiers, with file, span, reason and a suggested explicit parameter or module.
7. Emit separate source maps for host, registry and worker, compose incoming maps and check thrown stack locations. Preserve unused-export elimination without declaring registry side effects pure. In Vite, test literal module worker URLs, assets, dev transforms, production chunks, base paths and SSR boundaries. Invalidate dependent entries on HMR, reject or drain old jobs and retire their workers. Block stale replies by generation. Use CSP-compatible static URLs, with no blob or dynamic evaluation requirement.

## Runtime design

### Adapters and boot

Core should define a small transport with `post(message, transfer)`, listener registration returning an unsubscribe function, normalized failure and `terminate(): Promise<void>`. A factory supplies per-context capabilities for module workers, supported transfer kinds, shared memory, blocking rights, async waits and estimated parallelism. Keep probes lazy. Prefer conditional `browser` and `node` exports with a safe default that reports unavailable execution. Do not infer the host from a polyfilled `process`. Allow explicit adapter selection for ambiguous runtimes. Browser bundles must exclude `node:worker_threads`.

- **Browser.** Use a bundler-resolvable `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`. Register message, messageerror and error listeners immediately. Validate the ready handshake before dispatch. Termination has no portable exit acknowledgement. Invalidate the channel first and treat abrupt stop as unknown job outcome.
- **Node.** Use [worker_threads](https://nodejs.org/api/worker_threads.html) with a file URL to built ESM, `parentPort` in the entry and message, messageerror, error and exit listeners. Coalesce error and exit into one fault. Await termination. Release idle workers so a CLI can exit, retaining active work. Test actual process exit.
- **Wire.** Versioned discriminated messages include ready, run, success, failure, cancel and shutdown. Scope a request ID to worker generation and validate payload shape, protocol and target registry before invocation. Keep pending promises only on the host. Normalize non-Error throws and bounded name/message/stack/cause data. Redact sensitive paths. Handle uncloneable results with a minimal error envelope. Quarantine malformed frames, ignore recognized stale completions and never invoke arbitrary import paths from messages.

### Ownership and scheduling

- Reserve queue capacity first. At submission snapshot ordinary arguments as one structured-clone graph. Transfer only explicitly listed reachable unique ArrayBuffers. Validate before detaching, move into queue-owned storage via `structuredClone` and transfer those moved buffers on dispatch. Reject duplicate, detached or shared entries. Document irreversible ownership even on later cancellation. Reject unsupported hosts without an implicit copy. Track the cost of the extra clone.
- Start lazily. Use `availableParallelism()` or `hardwareConcurrency` as a hint. Initially try `max(1, min(4, hint - 1))` with a fallback of one. Require positive bounded overrides. One active task per worker. FIFO among compatible tasks with a finite waiting limit, initially twice pool size. Reject overload promptly. Measure fairness and oversubscription. Reserve actor capacity and route handles only to their owner generation.
- Start deadlines at submission. Reject already-aborted signals. Remove queued jobs immediately on abort or timeout. Once dispatched, reject the caller exactly once and request cooperative stop. A blocked CPU loop cannot service messages. After a grace period terminate dedicated task workers if needed. Do not reuse a slot until completion or retirement. Avoid killing unrelated actors. Document that side effects may persist. Clear all timers, listeners and pending entries on every path.
- Never retry dispatched work automatically after a crash. Replace lost capacity with capped exponential backoff and a retry budget. Fail waiting requests if recovery is exhausted. An idempotent close rejects new submissions, drains accepted work up to a deadline, terminates remaining workers, rejects leftovers and releases references. Define the same lifetime controls for the implicit default pool before stabilization.

## Browser limitations and explicit fallback

Consult the [HTML worker model](https://html.spec.whatwg.org/multipage/workers.html), [cross-origin isolation](https://html.spec.whatwg.org/multipage/browsers.html#cross-origin-isolation-modes), [secure contexts](https://w3c.github.io/webappsec-secure-contexts/), [CSP worker-src](https://www.w3.org/TR/CSP3/#directive-worker-src) and [waitAsync](https://tc39.es/ecma262/#sec-atomics.waitasync).

| Probe or constraint                                                                | Behavior                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module worker creation and ready handshake                                         | Report CSP, MIME, origin or unsupported worker errors with the entry URL. Allow ordinary cloned tasks without shared memory. Local execution would require deliberate opt-in.                                                                                    |
| Secure context and `crossOriginIsolated`                                           | Use HTTPS or a trustworthy development origin, `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Check permissions policy, third-party CORS/CORP assets and popup flows. Consider `credentialless` only after testing. |
| `SharedArrayBuffer` constructor, atomic view and actual cross-worker sharing probe | Require all for browser sharing. Report the missing capability and suggested headers. Never substitute RPC, a private buffer or a copied object. A static Pages documentation host cannot be assumed to provide these headers.                                   |
| Blocking permissions and `typeof Atomics.waitAsync`                                | Never block the browser main thread or spin there. Feature-test both immediate and promised results. Use bounded async version rechecks when appropriate, or reject APIs requiring unavailable waits. Only permit blocking in explicitly eligible workers.       |
| CSP and compatibility                                                              | Allow same-origin static scripts and `worker-src 'self'`. Test restrictive policies, iframes, isolated and ordinary contexts in Chromium, Firefox and WebKit. Record tested versions per capability before claiming support.                                     |

## Implementation roadmap

Prerequisites are phase gates for integration. Within each phase follow the task dependencies in parentheses. A task without a parent depends on the phase prerequisites. Check each box only after its observable result is tested. Research may conclude with a documented rejection. Phase gates require the relevant checks in [CONTRIBUTING.md](CONTRIBUTING.md).

### Phase 0 — Foundation

**Objective.** Make the repository reproducible and navigable without implying runtime support. **Prerequisites.** Owner brief and inspected checkout.

- [x] INIT-001 Create private ESM workspaces, document package responsibilities and reserve example and benchmark directories.
- [x] INIT-002 (INIT-001) Configure strict TypeScript, pnpm lockfile, Turbo builds, ESLint, Prettier, tsdown and Changesets.
- [x] INIT-003 (INIT-002) Add Vitest coverage of package boundaries and Pages URL selection.
- [x] DOCS-001 (INIT-001) Write this plan, contribution rules, agent guidance and publication findings.
- [x] DOCS-002 (DOCS-001) Build the Starlight landing page, navigation and proposal reference.
- [x] CI-001 (INIT-003, DOCS-002) Configure clean-checkout CI and a separate path-filtered Pages workflow.
- [ ] CI-002 (CI-001) Verify hosted CI and a Pages deployment after owner authorization and GitHub setup.

**Deliverables.** Workspace, lockfile, documentation and workflows. **Acceptance.** All package export targets exist after build, no library exports, docs work at root and project paths. **Tests.** Frozen install, format, lint, type checks, Vitest, both builds, rendered links and responsive inspection. **Risk.** Registry collision and environment-specific CI behavior. **Done when** local checks pass and hosted checks are recorded separately under CI-002.

### Phase 1 — Runtime abstraction

**Objective.** Exchange messages with real workers through one contract. **Prerequisites.** INIT-001–003 and CI-001. Hosted deployment is independent.

- [x] RT-001 Specify transport, capabilities, listener cleanup and termination semantics in core. Add contract tests with a deterministic test transport.
- [x] RT-002 (RT-001) Implement Node ESM spawn and parent port wiring. Echo a cloneable graph and observe exit once.
- [x] RT-003 (RT-001) Implement browser module entry and event normalization. Echo through a real served worker and reject a broken URL.
- [x] RT-004 (RT-002, RT-003) Select via conditional exports and runtime probes. Check the browser graph for Node imports.
- [x] RT-005 (RT-004) Run a common transfer, error, unsubscribe and double-termination suite in Node and Playwright.

**Deliverables.** Two adapters, fixture entries and capability matrix. **Acceptance.** Both hosts round-trip data and detach a transferred buffer, including without isolation. **Tests.** RT-005 plus failed launch and listener leak checks. **Risk.** Browser termination has weaker observability. **Done when** both adapters pass the same applicable contract in CI with differences documented.

### Phase 2 — Task execution

**Objective.** Execute an explicit registered export on a single worker. **Prerequisites.** RT-005.

- [x] RPC-001 Define the versioned message union and validators. Reject malformed, mismatched and unknown messages.
- [x] RPC-002 (RPC-001) Create a static ESM registry and ready handshake. Reject duplicate IDs, missing exports and stale manifests.
- [x] RPC-003 (RPC-002) Correlate IDs to pending promises, await handlers and dispatch responses to the matching caller.
- [x] RPC-004 (RPC-003) Encode thrown values and clone failures. Verify a later task still succeeds after a handler exception.
- [x] RPC-005 (RPC-004) Handle startup deadline, exit, duplicate responses and close. Prove pending count returns to zero.

**Deliverables.** Core RPC, worker entry and module fixture. **Acceptance.** Sync and async results and errors settle exactly once. **Tests.** Inject reordered and malformed frames, then execute real modules on both hosts. **Risk.** Exit and response race. **Done when** failure paths release listeners and no dynamic evaluation is needed.

### Phase 3 — Worker pools

**Objective.** Reuse workers with bounded resource use. **Prerequisites.** RPC-005.

- [x] POOL-001 Implement lazy sizing and a per-worker state machine. Check live plus starting workers never exceed the limit.
- [x] POOL-002 (POOL-001) Add FIFO admission, queue cap, overload errors and argument ownership at submission. Test zero waiting capacity.
- [x] POOL-003 (POOL-002) Attach AbortSignal and deadlines. Cover pre-abort, dequeue race, in-flight stop, grace expiry and late success.
- [x] POOL-004 (POOL-003) Retire failed generations and bound replacement attempts. Prove no automatic replay.
- [x] POOL-005 (POOL-004) Drain on close, expire idle workers and release default pool resources. Check Node process exit.

**Deliverables.** Scheduler, metrics for tests and pool lifecycle contract. **Acceptance.** No over-admission or unresolved accepted jobs after shutdown. **Tests.** Fake-clock state transitions plus saturation, crashes and noncooperative loops on real workers. **Risk.** Cancellation cannot undo side effects. **Done when** stress runs return queue and resource counts to baseline.

### Phase 4 — Shared memory MVP

**Objective.** Provide standalone integer and boolean records. **Prerequisites.** RT-005 for portability and POOL-005 for integrated stress runs. Layout work can proceed independently.

- [x] MEM-001 Define canonical schema, alignment and bounds. Compare deterministic layout fixtures and reject invalid fields.
- [x] MEM-002 (MEM-001) Allocate initialized buffers, brand wrappers and install checked atomic accessors. Test integer limits and boolean encoding.
- [x] MEM-003 (MEM-002) Encode descriptors and reconstruct views in a second worker. Reject corrupted bounds, tags and conflicting IDs.
- [x] MEM-004 (MEM-002) Add integer add, sub and exchange with old-value returns, wrapping tests and invalid-key errors.
- [x] MEM-005 (MEM-003, MEM-004, POOL-005) Stress contended updates, aliasing and publication. Exercise unavailable sharing explicitly.

**Deliverables.** Standalone memory workspace and descriptor specification. **Acceptance.** For N workers and M successful increments each, the final count is N × M within range and returned values form a permutation of 0 through N × M − 1. **Tests.** Seeded barriers, forced lost-update control, isolated browser and Node, negative non-isolated case. **Risk.** False claims about composite operations. **Done when** the memory package passes independently of compiler and scheduler imports.

### Phase 5 — Compiler MVP

**Objective.** Replace supported inline functions with statically registered modules. **Prerequisites.** RPC-005 and MEM-003 for the output ABI, MEM-005 before integration.

- [x] COMP-001 Parse TS and JS with Babel and locate imported API binding identities. Cover aliases, shadowing and type-only references.
- [x] COMP-002 (COMP-001) Classify free bindings and emit located diagnostics for writes, uncertain initialization, lexical receivers and unsupported values.
- [x] COMP-003 (COMP-002) Extract sync, async and recursive functions, preserve safe static imports and snapshot approved dependencies at binding.
- [x] COMP-004 (COMP-003) Emit deterministic worker modules, manifest, registration and host replacements with composed source maps.
- [x] COMP-005 (COMP-004) Integrate resolve, load and transform through Unplugin for Vite. Verify production chunks, dev updates, base paths and SSR separation.
- [x] COMP-006 (COMP-005) Execute emitted fixtures in real workers under CSP. Compare results and mapped failure locations with source expectations.

**Deliverables.** Compiler, Vite integration and positive and negative fixtures. **Acceptance.** The multiplier example executes without importing the host or evaluating strings. Unsupported captures fail with spans. **Tests.** Golden output, type checking, executable fixtures, HMR and CSP. **Risk.** Hoisting a read or repeating initialization changes behavior. **Done when** snapshots and runtime observations agree in dev and production builds.

### Phase 6 — Integrated MVP

**Objective.** Validate the proposed developer experience. **Prerequisites.** POOL-005, MEM-005 and COMP-006.

- [x] MVP-001 Wire facade overloads, explicit entry path and lazy pool lifecycle. Reject untransformed functions and infer arguments and awaited returns.
- [x] MVP-002 (MVP-001) Integrate `shared` and `atomic` with argument encoding and automatic shared capture. Verify aliases survive reconstruction.
- [x] MVP-003 (MVP-002) Build Node ESM and Vite browser examples for addition, recursion and progress. Run from clean outputs.
- [x] MVP-004 (MVP-003) Run end-to-end failure, shutdown, transfer, isolation and missing-transform scenarios. Verify no compiler code ships to workers.
- [x] MVP-005 (MVP-004) Review exported declarations, lifecycle defaults, diagnostics and compatibility table. Update the proposal labels only for verified behavior.

**Deliverables.** Two runnable examples and a reviewed API contract. **Acceptance.** Two increments produce 2, completion is visible and ordinary tasks run without shared memory. **Tests.** Type assertions, browser and Node consumers plus release-like local tarball inspection. **Risk.** Packaging differences hide broken URLs. **Done when** external fixture consumers pass without workspace path aliases. Publication remains gated.

### Phase 7 — Remote actors

**Objective.** Keep mutable class state on one worker. **Prerequisites.** MVP-005.

- [x] ACT-001 Register an explicit class and method allowlist, construct remotely and return a generation-bound handle.
- [x] ACT-002 (ACT-001) Implement a typed method proxy and affinity routing. Reject reserved names and forged or stale handles.
- [x] ACT-003 (ACT-002) Serialize async calls through a bounded mailbox. Test ordering through rejection and prevent self-deadlock.
- [x] ACT-004 (ACT-003) Drain on disposal and invalidate on owner death. Release affinity and test concurrent disposal.

**Deliverables.** Actor protocol and Counter example. **Acceptance.** Concurrent increments return unique ordered values per mailbox, independent actors retain separate state. **Tests.** Receiver binding, construction failure, worker loss, disposal and overload. **Risk.** Head-of-line blocking or leaked pinned workers. **Done when** repeated create/dispose cycles release all handles.

### Phase 8 — Advanced shared memory

**Objective.** Extend schemas without weakening consistency. **Prerequisites.** MEM-005 and MVP-005. Independent of actors.

- [x] MEM-101 Specify mutex ownership, wait capability and poison handling. Test aborted waiters, owner death and release in finally.
- [x] MEM-102 (MEM-101) Prototype aligned Float32, Float64 and BigInt fields. Compare bitwise CAS and lock strategies with NaN, signed-zero and boundary fixtures.
- [x] MEM-103 (MEM-101) Add bounded UTF-8 fields and stable decoding. Test multibyte overflow and concurrent readers.
- [x] MEM-104 (MEM-102, MEM-103) Compile nested fixed shapes and array strides. Reject cycles, resize and out-of-bounds indices.
- [x] MEM-105 (MEM-101) Implement version subscriptions, unsubscribe and nonblocking waits. Test missed wakeups, wrap and unavailable waitAsync.
- [x] MEM-106 (MEM-105) Evaluate bounded channels, barriers and ordered parallel mapping with cancellation and clean shutdown.

**Deliverables.** Versioned extensions with capability requirements. **Acceptance.** Unsupported variants fail explicitly, old layouts decode or reject deterministically. **Tests.** Cross-host contention, layout fuzzing, fairness and interrupted writers. **Risk.** Deadlock and torn snapshots. **Done when** each accepted variant has documented invariants and stress evidence.

### Phase 9 — Shared heap research

**Objective.** Determine whether safe dynamic collections are practical. **Prerequisites.** MEM-101–105 and a written lifetime ADR.

- [x] HEAP-001 Compare checked arena allocation and locked free lists on deterministic allocation traces. Measure fragmentation and out-of-memory behavior.
- [x] HEAP-002 (HEAP-001) Prototype generation-checked references and publication. Force slot reuse and reject stale handles.
- [x] HEAP-003 (HEAP-002) Prototype dynamic records and array resize with concurrent readers. Inject allocation failures before publication.
- [x] HEAP-004 (HEAP-003) Compare reference counting, cycle tracing, epochs and arena teardown with worker loss and queued roots.
- [x] HEAP-005 (HEAP-004) Stress concurrent allocation and coalescing, measure contention and write a go/no-go ADR for the players example.

**Deliverables.** Isolated prototypes, reproducible traces and decision. **Acceptance.** No overlapping live blocks, stale access or silent corruption in the model. Report unsupported failure modes. **Tests.** Randomized model comparisons, cyclic graphs, forced crash and fragmentation workloads. **Risk.** Unbounded retention or ABA. **Done when** safety limits and measured costs justify a decision, including deferral.

### Phase 10 — Ecosystem

**Objective.** Expand only where parity can be tested. **Prerequisites.** MVP-005 for the baseline. Heap research is optional.

- [x] ECO-001 Run shared compiler fixtures through Rollup and Rolldown, checking chunk references and maps separately.
- [x] ECO-002 (ECO-001) Adapt Webpack and Rspack worker emission. Verify public paths and watch invalidation for each.
- [x] ECO-003 (ECO-001) Validate esbuild and Bun build hooks. Document missing hooks with a reproducible fixture.
- [x] ECO-004 Compare Node loader hooks with an ahead-of-time CLI. Verify ESM resolution, stack traces and worker startup from another directory.
- [x] ECO-005 Run transport and capability suites in Bun and Deno separately. Test permissions and termination before advertising either runtime.
- [x] ECO-006 (ECO-001, ECO-004) Verify one SSR framework's client/server split, hydration and dev reload. Record the supported configuration.
- [x] ECO-007 (ECO-005) Profile the benchmark suite, optimize a measured bottleneck and compare correctness and regression data.

**Deliverables.** Per-target fixtures, CLI/loader decision and support matrix. **Acceptance.** Every supported target runs its documented examples in CI. **Tests.** Cold builds, watch rebuilds, asset URLs, worker failures and performance baselines. **Risk.** Hook parity and runtime names hide semantic differences. **Done when** unsupported combinations are explicit and each advertised target has a maintainer and reproducible test.

## Testing strategy

| Layer         | Required evidence                                                                                                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit and type | Vitest for validators, layouts, queue transitions and error encoding. Strict positive and expected-error type fixtures for inference and excluded keys. Use fake time only for deterministic policy tests.                                                        |
| Integration   | Run actual built ESM worker files and disposable consumer applications. Exercise clone failures, transfer detachment, abort, timeout, late responses and double shutdown. Fail tests on unhandled errors.                                                         |
| Browser       | Introduce Playwright in RT-003. Serve isolated and ordinary origins plus a restrictive CSP variant. Assert probes before testing behavior. Gate on Chromium and run Firefox/WebKit before support claims. Never treat missing isolation as a passing shared test. |
| Cross-runtime | Reuse a transport contract corpus and normalized traces. Assert capability-specific rejections. Record host versions and isolate unsupported features from failures.                                                                                              |
| Compiler      | Snapshot normalized host and worker code, diagnostics and manifests. Execute generated output, trace source maps, verify equivalent results and evaluation order. Review diffs individually.                                                                      |
| Concurrency   | Force interleavings with barriers, record seed, operation log and worker count. Check exact invariants against a sequential model, use watchdogs and repeat under load. A passing stress run alone cannot prove safety.                                           |
| Leaks         | Repeat spawn/close and subscribe/dispose. Check outstanding requests, timers, ports, worker exits, retained buffers, heap and RSS trends after warmup. Investigate sustained growth with snapshots. Avoid depending on finalizer timing.                          |
| Regression    | Keep short deterministic checks per PR. Schedule longer race, soak and performance jobs on controlled runners after baselines exist. Archive raw traces and rerun failures with the same seed.                                                                    |

## Benchmark strategy

No measurements have been collected. Build correctness-checked workloads before collecting timings.

1. Compare same-thread native JS with native Web Workers and Node `worker_threads` on equivalent hosts. Separate a no-op round trip, CPU kernels, bulk byte transforms and contended counters. Keep input, result checks and total work constant.
2. Compare structured clone, transferable ArrayBuffer and SharedArrayBuffer for several representative payload sizes including empty, 1 KiB and 1 MiB. Account for creating or returning detached buffers. Separate setup, copying and synchronization. Add Threadly RPC, shared object access versus direct atomics and Threadly pools versus identical native pool sizes.
3. Sweep one, two, four and higher worker counts up to and beyond available parallelism. Include saturated and lightly loaded queues, cold spawn-to-ready, first result, warm reuse and shutdown. Isolate queue wait from service time.
4. Record completed jobs per second, p50/p95/p99 latency, startup overhead, CPU, peak RSS, heap and shared/external memory where observable. Report unavailable counters explicitly. Track speedup relative to single-thread work and efficiency per worker.
5. Pin runtime, browser, OS, CPU, power mode, build flags, isolation headers and revision. Warm up separately, randomize variant order and repeat independent runs. Publish raw samples, medians and uncertainty intervals. Set regression thresholds only after measuring variance on dedicated hardware.

## Open questions and architectural decisions

Write short ADRs with context, alternatives, decision, consequences and a falsifiable test. Priorities reflect dependency order.

| Priority | ADR                     | Open decision and experiment                                                                                                                            |
| -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0       | ADR-001 before RT-001   | Transport lifecycle and capability ownership. Can browser retirement and Node exit share one observable contract? Probe failed startup and termination. |
| P0       | ADR-002 before RPC-001  | Registry, protocol compatibility and worker entry resolution. Compare one manifest per application with per-task chunks under CSP.                      |
| P0       | ADR-003 before POOL-002 | Snapshot time, transfer ownership, implicit pool disposal and forced cancellation. Measure double cloning and process exit.                             |
| P0       | ADR-004 before MEM-001  | Descriptor trust, alignment, aliases and overflow. Compare inferred records with explicit schemas using corrupted descriptors.                          |
| P0       | ADR-005 before COMP-001 | Parser, safe binding subset, module side effects and capture ABI. Evaluate a fixture corpus and transformation cost.                                    |
| P1       | ADR-006 before MVP-005  | Overload ergonomics, default pool shutdown, package exports and supported runtime floors. Test standalone consumers.                                    |
| P1       | ADR-007 before ACT-001  | Actor isolation, mailbox fairness and disposal. Compare reserved workers with shared affinity.                                                          |
| P1       | ADR-008 before MEM-101  | Lock recovery, notifications and optional increment rewriting. Verify expression traces and liveness under writer death.                                |
| P2       | ADR-009 before HEAP-001 | Root ownership, reclamation and failure semantics. Define a lifetime model and rejection criteria.                                                      |
| P2       | ADR-010 before ECO-001  | Bundler compatibility promise and loader versus prebuild. Require capability tests per target.                                                          |

Keep naming, rights to publish and licensing separate from technical readiness. A working MVP does not grant release authorization.
