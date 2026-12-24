import {
  freeSlotIndex,
  gateIndex,
  gateWaitersIndex,
  issuedPinIndex,
  maxUint32,
  newArenaBuffer,
  openArenaLayout,
  ownerCount,
  pinWords,
  slotBody,
  slotCapacity,
  slotGeneration,
  slotIssued,
  slotNext,
  slotSize,
  slotTag,
  slotWords,
  versionIndex,
} from './arena-layout.js'
import { ArenaEdits, ArenaSpace, arenaError } from './arena-storage.js'

const poisoned = -1
const maxInt32 = 0x7fffffff

// Token low bits select the participant slot; upper bits prevent reuse of a retired token.
const ownerStateCount = 4
const reserved = 1
const attached = 2

/** Node identity within one arena. An old generation never names a replacement node. */
export type Ref = { slot: number; generation: number }

type Entry = { base: number; tag: number; offset: number; size: number; capacity: number }

/** Internal SAB storage for one value graph. Bytes are accessible only under its exclusive gate. */
export class Arena {
  /** Fixed backing storage for transport to trusted participants only. */
  readonly buffer: SharedArrayBuffer
  /** Unique activated participant token in this arena. */
  readonly token: number
  /** Stable 128-bit arena ID, represented as 32 hexadecimal characters. */
  readonly id: string
  /** Int32 word index used to observe committed graph changes. */
  readonly changeIndex = versionIndex
  readonly #layout: ReturnType<typeof openArenaLayout>
  readonly #words: Uint32Array<SharedArrayBuffer>
  readonly #control: Int32Array<SharedArrayBuffer>
  readonly #bytes: Uint8Array<SharedArrayBuffer>
  readonly #space: ArenaSpace
  #edits: ArenaEdits | undefined
  #writing = false
  #tracing = false

  private constructor(
    buffer: SharedArrayBuffer,
    token?: number,
    private readonly blocking = false,
  ) {
    this.#layout = openArenaLayout(buffer)
    this.buffer = buffer
    this.id = this.#layout.id
    this.#words = new Uint32Array(buffer)
    this.#control = new Int32Array(buffer, 0, this.#layout.pinsAt)
    this.#bytes = new Uint8Array(buffer)
    this.#space = new ArenaSpace(
      this.#words,
      this.#layout.bodiesAt,
      this.#layout.length,
      (message) => this.#corrupt(message),
    )
    this.#checkPoison()
    this.token = token ?? this.reserveOwner()
    const { index, state } = this.#participant(this.token)
    if (
      Atomics.compareExchange(this.#control, index, state + reserved, state + attached) !==
      state + reserved
    ) {
      throw new ReferenceError('Arena participant reservation is not available')
    }
  }

  /** Allocate a graph with a payload capacity in bytes, rounded up to eight, plus fixed metadata. */
  static create(capacity: number): Arena {
    return Arena.attach(newArenaBuffer(capacity))
  }

  /** Validate the fixed arena header and read its ID without reserving a participant. */
  static identify(buffer: SharedArrayBuffer): string {
    return openArenaLayout(buffer).id
  }

  /** Attach as a new participant, or claim a previously reserved token exactly once. */
  static attach(buffer: SharedArrayBuffer, token?: number, blocking = false): Arena {
    return new Arena(buffer, token, blocking)
  }

  /** Last committed logical graph version. Pin bookkeeping and reclamation do not change it. */
  get version(): number {
    this.#checkPoison()
    return Atomics.load(this.#control, versionIndex)
  }

  #checkPoison(): void {
    if (Atomics.load(this.#control, gateIndex) === poisoned) {
      throw arenaError('PoisonedError', 'Shared graph arena is poisoned')
    }
  }

  #corrupt(message: string): never {
    this.poison()
    throw arenaError('PoisonedError', message)
  }

  #participant(token: number): { index: number; state: number } {
    if (!Number.isInteger(token) || token < ownerCount || token > maxInt32) {
      throw new TypeError('Invalid arena participant token')
    }
    const slot = token % ownerCount
    return {
      index: this.#layout.ownersAt + slot,
      state: ((token - slot) / ownerCount) * ownerStateCount,
    }
  }

  #ownerKind(token: number): number {
    const { index, state } = this.#participant(token)
    return Atomics.load(this.#control, index) - state
  }

  /** Reserve a fresh owner token for handoff, without taking the heap gate. */
  reserveOwner(): number {
    this.#checkPoison()
    // Start after this participant's slot to distribute replacement churn over the table.
    const start = this.token === undefined ? 0 : (this.token + 1) % ownerCount
    for (let step = 0; step < ownerCount; step++) {
      const slot = (start + step) % ownerCount
      const index = this.#layout.ownersAt + slot
      const previous = Atomics.load(this.#control, index)
      if (previous % ownerStateCount !== 0) continue
      const state = previous + ownerStateCount
      const token = (state / ownerStateCount) * ownerCount + slot
      if (token > maxInt32) continue
      if (Atomics.compareExchange(this.#control, index, previous, state + reserved) === previous) {
        return token
      }
    }
    throw arenaError('CapacityError', 'Arena participant table is full or exhausted')
  }

  /**
   * Retire a participant only after proving it will no longer access the arena.
   * If it died holding the gate, permanently poison the arena. Otherwise its pins cease being
   * roots immediately; pin allocation or collection reclaims their records under the gate.
   */
  retire(owner: number): void {
    const { index, state } = this.#participant(owner)
    for (;;) {
      const previous = Atomics.load(this.#control, index)
      if (previous !== state + reserved && previous !== state + attached) return
      if (Atomics.compareExchange(this.#control, index, previous, state) === previous) break
    }

    if (Atomics.compareExchange(this.#control, gateIndex, owner, poisoned) === owner) {
      Atomics.notify(this.#control, gateIndex)
      Atomics.notify(this.#control, versionIndex)
    }
  }

  /** Permanently prevent access when it is unsafe to recover or release the gate. */
  poison(): void {
    Atomics.store(this.#control, gateIndex, poisoned)
    Atomics.notify(this.#control, gateIndex)
    Atomics.notify(this.#control, versionIndex)
  }

  #acquire(): void {
    let owner = Atomics.compareExchange(this.#control, gateIndex, 0, this.token)
    if (owner === 0) return
    // Only a worker with blocking support may wait. Never steal the gate or replay an edit.
    if (owner > 0 && owner !== this.token && this.blocking) {
      const deadline = performance.now() + 25
      Atomics.add(this.#control, gateWaitersIndex, 1)
      try {
        while (owner > 0) {
          const remaining = deadline - performance.now()
          if (remaining <= 0) break
          Atomics.wait(this.#control, gateIndex, owner, remaining)
          owner = Atomics.compareExchange(this.#control, gateIndex, 0, this.token)
          if (owner === 0) return
        }
      } finally {
        Atomics.sub(this.#control, gateWaitersIndex, 1)
      }
    }
    this.#checkPoison()
    throw arenaError('BusyError', 'Shared graph arena is busy')
  }

  /**
   * Acquire before entering, or fail with BusyError without running the callback.
   * Run synchronously, rolling back storage changes and pins if the callback throws.
   * Logical writes increment the version once on success. Never call user code under this gate.
   */
  run<T>(write: boolean, fn: () => T): T {
    this.#checkPoison()
    if (this.#ownerKind(this.token) !== attached) {
      throw new ReferenceError('Arena participant is retired')
    }
    this.#acquire()

    const edits = new ArenaEdits(this.#words, this.#bytes)
    this.#edits = edits
    this.#writing = write
    let committed = false
    try {
      // Retirement can race with the first ownership check before the gate CAS.
      if (this.#ownerKind(this.token) !== attached) {
        throw new ReferenceError('Arena participant is retired')
      }
      const result = fn()
      if (result instanceof Promise) throw new TypeError('Arena operations must be synchronous')
      this.#checkPoison()
      if (edits.changed) {
        const version = Atomics.load(this.#control, versionIndex)
        if (version === maxInt32) throw arenaError('CapacityError', 'Arena versions exhausted')
        Atomics.store(this.#control, versionIndex, version + 1)
      }
      committed = Atomics.compareExchange(this.#control, gateIndex, this.token, 0) === this.token
      if (!committed) this.#corrupt('Arena gate ownership was lost')
      return result
    } catch (error) {
      edits.rollback()
      throw error
    } finally {
      this.#edits = undefined
      if (!committed) Atomics.compareExchange(this.#control, gateIndex, this.token, 0)
      if (Atomics.load(this.#control, gateWaitersIndex)) Atomics.notify(this.#control, gateIndex, 1)
      if (committed && edits.changed) Atomics.notify(this.#control, versionIndex)
    }
  }

  #access(write = false): ArenaEdits {
    this.#checkPoison()
    const edits = this.#edits
    if (!edits || this.#tracing || (write && !this.#writing)) {
      throw new Error('Arena storage operation requires the appropriate gate')
    }
    return edits
  }

  // Local facade cache entries must follow the same commit as their arena pins.
  onRollback(undo: () => void) {
    this.#access().onRollback(undo)
  }

  #entry({ slot, generation }: Ref): Entry {
    if (!Number.isInteger(slot) || slot <= 0 || slot >= this.#layout.slots) {
      throw new ReferenceError('Invalid arena reference slot')
    }
    const base = this.#layout.slotsAt + slot * slotWords
    const offset = this.#words[base + slotBody]!
    if (offset === 0 || generation === 0 || this.#words[base + slotGeneration] !== generation) {
      throw new ReferenceError('Stale arena reference')
    }
    const capacity = this.#words[base + slotCapacity]!
    const size = this.#words[base + slotSize]!
    this.#space.checkRange(offset, capacity)
    if (size > capacity || generation > this.#words[base + slotIssued]!) {
      this.#corrupt('Invalid live arena directory entry')
    }
    return { base, tag: this.#words[base + slotTag]!, offset, size, capacity }
  }

  #nextSlot(): { slot: number; base: number; next: number; generation: number } {
    let slot = this.#words[freeSlotIndex]!
    while (slot !== 0) {
      if (slot >= this.#layout.slots) this.#corrupt('Invalid free arena directory slot')
      const base = this.#layout.slotsAt + slot * slotWords
      const next = this.#words[base + slotNext]!
      if (
        this.#words[base + slotBody] !== 0 ||
        next >= this.#layout.slots ||
        (next !== 0 && next <= slot)
      ) {
        this.#corrupt('Invalid free arena directory chain')
      }
      const issued = this.#words[base + slotIssued]!
      if (issued < maxUint32) return { slot, base, next, generation: issued + 1 }
      slot = next
    }
    throw arenaError('CapacityError', 'Arena directory is full or exhausted')
  }

  /** Allocate a zeroed node under a write gate. Tag must be an unsigned 32-bit integer. */
  allocate(tag: number, size: number): Ref {
    const edits = this.#access(true)
    if (!Number.isInteger(tag) || tag < 0 || tag > maxUint32) {
      throw new TypeError('Invalid arena node tag')
    }
    if (!Number.isInteger(size) || size < 0 || size > maxUint32) {
      throw new RangeError('Invalid arena node byte length')
    }

    const { slot, base, next, generation } = this.#nextSlot()
    const { offset, capacity } = this.#space.allocate(edits, size)
    edits.body(offset, capacity).fill(0)
    edits.word(freeSlotIndex, next)
    // Burn provisional generations even if a callback leaks an aborted reference.
    this.#words[base + slotIssued] = generation
    edits.word(base + slotGeneration, generation)
    edits.word(base + slotTag, tag)
    edits.word(base + slotBody, offset)
    edits.word(base + slotSize, size)
    edits.word(base + slotCapacity, capacity)
    edits.changed = true
    return { slot, generation }
  }

  /** Read the validated node tag under the gate. */
  tag(ref: Ref): number {
    this.#access()
    return this.#entry(ref).tag
  }

  /** Borrow immutable bytes under the gate, only until the node is replaced or collected. */
  read(ref: Ref): Uint8Array<SharedArrayBuffer> {
    this.#access()
    return this.#body(this.#entry(ref))
  }

  #body({ offset, size }: Entry): Uint8Array<SharedArrayBuffer> {
    return this.#bytes.subarray(offset, offset + size)
  }

  /** Replace the body under a write gate without changing the node identity. Copies the input. */
  replace(ref: Ref, bytes: Uint8Array): void {
    const edits = this.#access(true)
    const entry = this.#entry(ref)
    if (bytes.length === entry.size && this.#body(entry).every((byte, i) => byte === bytes[i])) {
      return
    }

    if (bytes.length <= entry.capacity) {
      const body = edits.body(entry.offset, Math.max(entry.size, bytes.length))
      body.set(bytes)
      body.fill(0, bytes.length)
    } else {
      const { offset, capacity } = this.#space.allocate(edits, bytes.length)
      edits.body(offset, bytes.length).set(bytes)
      edits.word(entry.base + slotBody, offset)
      edits.word(entry.base + slotCapacity, capacity)
      this.#space.release(edits, entry.offset, entry.capacity)
    }
    edits.word(entry.base + slotSize, bytes.length)
    edits.changed = true
  }

  #rootOwnerLive(owner: number): boolean {
    const kind = this.#ownerKind(owner)
    return kind === reserved || kind === attached
  }

  /** Root a node under either gate mode, optionally for a reserved or active participant. */
  pin(ref: Ref, owner = this.token): number {
    const edits = this.#access()
    this.#entry(ref)
    if (!this.#rootOwnerLive(owner)) throw new ReferenceError('Arena participant is retired')
    const last = this.#words[issuedPinIndex]!
    if (last === maxUint32) throw arenaError('CapacityError', 'Arena pin IDs exhausted')

    for (let pin = 0; pin < this.#layout.pins; pin++) {
      const base = this.#layout.pinsAt + pin * pinWords
      if (this.#words[base] !== 0 && this.#rootOwnerLive(this.#words[base + 3]!)) continue
      const id = last + 1
      this.#words[issuedPinIndex] = id
      edits.word(base, id)
      edits.word(base + 1, ref.slot)
      edits.word(base + 2, ref.generation)
      edits.word(base + 3, owner)
      return id
    }
    throw arenaError('CapacityError', 'Arena root table is full')
  }

  /** Drop a pin under either gate mode. A released ID never affects a replacement pin. */
  unpin(id: number): void {
    const edits = this.#access()
    if (!Number.isInteger(id) || id <= 0 || id > maxUint32) {
      throw new TypeError('Invalid arena pin ID')
    }
    for (let pin = 0; pin < this.#layout.pins; pin++) {
      const base = this.#layout.pinsAt + pin * pinWords
      if (this.#words[base] === id) {
        edits.word(base, 0)
        return
      }
    }
  }

  /** Trace from active roots and reclaim unreachable nodes under a write gate. */
  collect(edges: (tag: number, bytes: Uint8Array) => Ref[]): void {
    const edits = this.#access(true)
    const pending: Entry[] = []
    const marked = new Uint8Array(this.#layout.slots)
    const mark = (ref: Ref) => {
      // Even a previously visited slot can arrive through a stale edge.
      const entry = this.#entry(ref)
      if (marked[ref.slot]) return
      marked[ref.slot] = 1
      pending.push(entry)
    }

    this.#tracing = true
    try {
      for (let pin = 0; pin < this.#layout.pins; pin++) {
        const base = this.#layout.pinsAt + pin * pinWords
        if (this.#words[base] === 0) continue
        if (this.#rootOwnerLive(this.#words[base + 3]!)) {
          mark({ slot: this.#words[base + 1]!, generation: this.#words[base + 2]! })
        } else {
          edits.word(base, 0)
        }
      }
      while (pending.length) {
        const entry = pending.pop()!
        for (const edge of edges(entry.tag, this.#body(entry))) mark(edge)
      }
    } catch (error) {
      this.poison()
      const failure = arenaError('PoisonedError', 'Cannot trace an invalid arena graph')
      failure.cause = error
      throw failure
    } finally {
      this.#tracing = false
    }

    const live: Array<{ offset: number; capacity: number }> = []
    let reclaimed = false
    let head = 0
    for (let slot = this.#layout.slots - 1; slot > 0; slot--) {
      const base = this.#layout.slotsAt + slot * slotWords
      if (marked[slot]) {
        live.push({
          offset: this.#words[base + slotBody]!,
          capacity: this.#words[base + slotCapacity]!,
        })
        continue
      }
      if (this.#words[base + slotBody] !== 0) {
        edits.word(base + slotBody, 0)
        reclaimed = true
      }
      if (this.#words[base + slotIssued] !== maxUint32) {
        edits.word(base + slotNext, head)
        head = slot
      }
    }
    edits.word(freeSlotIndex, head)
    if (reclaimed) this.#space.rebuild(edits, live)
  }
}
