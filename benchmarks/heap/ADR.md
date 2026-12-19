# ADR: Shared heap lifetime and recovery

**Status:** Research decision, 2026-12-19

## Decision

Use one fixed SharedArrayBuffer with a cooperative lock, a block table and one published root. A handle carries the heap identity, slot and generation. Clear bytes before publication and retire a slot after its final generation. Check the generation under the same lock used for allocation. The current root cannot be released or overwritten through the block API.

Resize and player insertion allocate and initialize a replacement under the lock before publishing it. Readers copy a complete snapshot before releasing the lock. Failed allocation leaves the old root in place. The coordinator may replace the dead owner's lock token with a poison sentinel after observing confirmed worker exit. It leaves the heap poisoned and wakes waiters. An unrelated or already released token cannot poison the heap.

## Lifetime comparison

| Strategy              | Behavior on the fixture                                                                            | Cost or dependency                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Published roots alone | Follows the current root and misses a queued handle to a replaced block                            | Queued work needs an explicit lease                                |
| Reference counting    | A counted queue root keeps its payload reachable. An unrooted cycle retains both vertices          | Every handoff and worker exit needs balanced ownership accounting  |
| Graph tracing         | Starting at published and queued roots retains their children and identifies the unreachable cycle | The scheduler needs a complete, stable root set                    |
| Epoch reclamation     | An unconfirmed reader from before retirement blocks reuse of retired blocks                        | Quiescence acknowledgements or confirmed exits complete retirement |
| Arena teardown        | Reclaims the whole arena once roots, queued work and readers are gone                              | Retains to the end of the arena lifetime                           |

The executable comparison models these lifetime rules. The allocator implements the single published root and immediate stale-reference detection. A real worker holding a queued reference demonstrates the gap between detecting stale access and retaining the payload.

## Consequences

Defer a public shared heap. The coalescing allocator recovers space on the tested trace and after contended workloads. The global lock still serializes operations and every read copies its payload. The fixture has one root and terminal poison handling. Dynamic collections need coordinated queue leases, reclamation and a recovery policy that can establish worker quiescence.
