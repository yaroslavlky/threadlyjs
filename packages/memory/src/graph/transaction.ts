import { type Arena, type Ref } from './arena.js'
import { gateIndex } from './arena-layout.js'
import { asView, views } from './session.js'
import type { Shared, SharedHandle, TransactionOptions } from './types.js'
import { createFacade, remapEdges, type Context } from './values.js'
import { waitForWord } from '../synchronization/wait.js'

interface Change {
  ref: Ref
  tag: number
  bytes: Uint8Array
}

// Physical slots are bounded by the arena directory. Draft slots never enter shared memory.
const firstTemporary = 0x80000000

class Draft implements Context {
  readonly arena = this
  private staged = new Map<number, Change>()
  private facades = new Map<number, object>()
  private references = new WeakMap<object, Ref>()
  private next = firstTemporary
  private valid = true
  private sealed = false

  constructor(
    private source: Arena,
    private version: number,
  ) {}

  private check() {
    if (!this.valid) throw new ReferenceError('Expired transaction draft')
    if (this.version !== this.source.version) {
      const error = new Error('Shared graph changed during transaction')
      error.name = 'ConflictError'
      throw error
    }
  }

  seal() {
    this.sealed = true
  }

  run<T>(_write: boolean, fn: () => T): T {
    if (this.sealed) throw new ReferenceError('Expired transaction draft')
    try {
      return this.source.run(false, () => {
        this.check()
        return fn()
      })
    } catch (error) {
      this.valid = false
      throw error
    }
  }

  lookup = (value: object) => {
    if (views.has(value)) throw new TypeError('Use the transaction draft to link nodes')
    return this.references.get(value)
  }

  wrap = (ref: Ref) => {
    let facade = this.facades.get(ref.slot)
    if (!facade) {
      facade = createFacade(this, ref)
      this.facades.set(ref.slot, facade)
      this.references.set(facade, ref)
    }
    return facade
  }

  allocate(tag: number, size: number) {
    if (this.next > 0xffffffff || size > this.source.buffer.byteLength) {
      throw new RangeError('Transaction exceeds graph capacity')
    }
    const ref = { slot: this.next++, generation: 1 }
    this.staged.set(ref.slot, { ref, tag, bytes: new Uint8Array(size) })
    return ref
  }

  read(ref: Ref) {
    return this.staged.get(ref.slot)?.bytes ?? this.source.read(ref)
  }

  tag(ref: Ref) {
    return this.staged.get(ref.slot)?.tag ?? this.source.tag(ref)
  }

  replace(ref: Ref, bytes: Uint8Array) {
    this.staged.set(ref.slot, { ref, tag: this.tag(ref), bytes: bytes.slice() })
  }

  commit() {
    this.check()
    const allocated = new Map<number, Ref>()
    for (const { ref, tag, bytes } of this.staged.values()) {
      if (ref.slot >= firstTemporary) {
        allocated.set(ref.slot, this.source.allocate(tag, bytes.length))
      }
    }
    const resolve = (ref: Ref) => allocated.get(ref.slot) ?? ref
    for (const { ref, tag, bytes } of this.staged.values()) {
      if (allocated.size) remapEdges(tag, bytes, resolve)
      this.source.replace(resolve(ref), bytes)
    }
  }

  revoke() {
    this.valid = false
    this.facades.clear()
    this.staged.clear()
  }
}

let inEdit = false

/** Edit one graph optimistically. The synchronous callback runs once, outside the gate.
 * Conflicts and contention during draft reads reject without publishing any changes.
 * @experimental
 */
export async function transaction<T extends object>(
  state: SharedHandle<T>,
  edit: (draft: Shared<T>) => void,
  { signal, timeoutMs = 5000 }: TransactionOptions = {},
): Promise<void> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new RangeError('Invalid timeoutMs')
  if (inEdit) throw new TypeError('Nested transactions are unsupported')
  const { context, ref } = asView(state)
  const { arena } = context
  const words = new Int32Array(arena.buffer)
  const deadline = performance.now() + timeoutMs
  function checkDeadline() {
    context.check()
    signal?.throwIfAborted()
    if (performance.now() >= deadline) {
      throw new DOMException('Transaction timed out', 'TimeoutError')
    }
  }
  async function acquire<R>(write: boolean, operation: () => R): Promise<R> {
    for (;;) {
      checkDeadline()
      try {
        return arena.run(write, operation)
      } catch (error) {
        if (!(error instanceof Error && error.name === 'BusyError')) throw error
        const held = Atomics.load(words, gateIndex)
        if (held) await waitForWord(words, gateIndex, held, signal)
        else await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
  }
  context.outstanding++
  try {
    const draft = await acquire(false, () => new Draft(arena, arena.version))
    try {
      checkDeadline()
      const value = draft.run(false, () => draft.wrap(ref)) as Shared<T>
      inEdit = context.editing = true
      try {
        const result: unknown = edit(value)
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => {})
          throw new TypeError('Graph transaction callbacks must be synchronous')
        }
      } finally {
        draft.seal()
        inEdit = context.editing = false
      }
      await acquire(true, () => {
        checkDeadline()
        draft.commit()
      })
    } finally {
      draft.revoke()
    }
  } finally {
    context.outstanding--
  }
}
