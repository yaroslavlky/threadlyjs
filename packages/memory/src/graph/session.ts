import { waitForWord } from '../synchronization/wait.js'
import { gateIndex } from './arena-layout.js'
import { dataValue, fixedBufferLength } from '../layout.js'
import { Arena, type Ref } from './arena.js'
import { createFacade, edges, type Context } from './values.js'

interface View {
  context: GraphContext
  ref: Ref
}

export const views = new WeakMap<object, View>()
const hosts = new WeakMap<SharedArrayBuffer, GraphContext>()
const carriers = new WeakMap<GraphDescriptor, object>()

/** Internal wire record for a trusted worker connection. @experimental */
export interface GraphDescriptor extends Ref {
  readonly kind: 'threadly:graph'
  readonly version: 1
  readonly id: string
  readonly buffer: SharedArrayBuffer
  owner: number
}

export function asView(value: object): View {
  const view = views.get(value)
  if (!view) throw new TypeError('Expected a shared graph')
  view.context.check()
  return view
}

export class GraphContext implements Context {
  private cache = new Map<number, { view: WeakRef<object>; pin: number; generation: number }>()
  private subscriptions = new Set<() => void>()
  closed = false
  root?: Ref
  outstanding = 0
  editing = false
  private compound = false

  constructor(
    readonly arena: Arena,
    readonly host: boolean,
  ) {
    if (host) hosts.set(arena.buffer, this)
  }

  check() {
    if (this.closed) throw new ReferenceError('Shared graph view has expired')
    if (this.editing) throw new TypeError('Use the transaction draft while editing')
  }

  run<T>(write: boolean, fn: () => T): T {
    this.check()
    if (this.compound) return fn()
    try {
      return this.arena.run(write, fn)
    } catch (error) {
      // Only retry internal mutation code after rollback. Never trace a large
      // graph on the browser main thread or replay a transaction callback.
      if (
        !(error instanceof Error && error.name === 'CapacityError') ||
        (typeof document !== 'undefined' && this.arena.buffer.byteLength > 128 * 1024)
      ) {
        throw error
      }
      this.collect()
      return this.arena.run(write, fn)
    }
  }

  // Only for the built-in numeric operations. Never run application callbacks here.
  numeric(fn: () => number) {
    return this.run(true, () => {
      this.compound = true
      try {
        return fn()
      } finally {
        this.compound = false
      }
    })
  }

  lookup = (value: object) => {
    const view = views.get(value)
    if (!view) return undefined
    if (view.context !== this) throw new TypeError('Cannot link different shared graphs')
    return view.ref
  }

  cached(ref: Ref) {
    const entry = this.cache.get(ref.slot)
    if (entry?.generation === ref.generation) return entry.view.deref()
  }

  wrap = (ref: Ref) => {
    this.arena.tag(ref)
    const previous = this.cache.get(ref.slot)
    const existing = this.cached(ref)
    if (existing) return existing
    const facade = createFacade(this, ref)
    const pin = this.arena.pin(ref)
    if (previous) this.arena.unpin(previous.pin)
    this.arena.onRollback(() => {
      views.delete(facade)
      if (previous) this.cache.set(ref.slot, previous)
      else this.cache.delete(ref.slot)
    })
    this.cache.set(ref.slot, { view: new WeakRef(facade), pin, generation: ref.generation })
    views.set(facade, { context: this, ref })
    return facade
  }

  collect() {
    this.check()
    this.arena.run(true, () => {
      for (const [slot, entry] of this.cache) {
        if (!entry.view.deref()) {
          this.arena.unpin(entry.pin)
          this.arena.onRollback(() => this.cache.set(slot, entry))
          this.cache.delete(slot)
        }
      }
      this.arena.collect(edges)
    })
  }

  subscribe(stop: () => void) {
    this.subscriptions.add(stop)
    return () => {
      this.subscriptions.delete(stop)
      stop()
    }
  }

  revoke() {
    this.closed = true
    for (const stop of this.subscriptions) stop()
    this.subscriptions.clear()
    this.cache.clear()
    if (this.host) hosts.delete(this.arena.buffer)
  }
}

/** Return a descriptor for the current graph view. Only the RPC layer may grant an owner. @experimental */
export function describeGraph(value: unknown): GraphDescriptor | undefined {
  if (!value || typeof value !== 'object' || !views.has(value)) return
  const { context, ref } = asView(value)
  const { buffer, id, token } = context.arena
  const descriptor: GraphDescriptor = {
    kind: 'threadly:graph',
    version: 1,
    buffer,
    id,
    owner: context.host ? 0 : token,
    slot: ref.slot,
    generation: ref.generation,
  }
  // An ordinary capture can outlive the variable it came from.
  carriers.set(descriptor, value)
  return descriptor
}

interface Participant {
  pinned: Set<object>
  context: GraphContext
  owner: number
}

class PinContention extends Error {
  readonly words: Int32Array<SharedArrayBuffer>
  readonly held: number

  constructor(arena: Arena, cause: Error) {
    super('Graph pin is busy', { cause })
    this.words = new Int32Array(arena.buffer)
    this.held = Atomics.load(this.words, gateIndex)
  }
}

const decoding: GraphScope[] = []

/** Owns graph registrations for a single call, batch or actor. @experimental */
export class GraphScope {
  private participants = new Map<string, Participant>()
  private released = false

  /** Worker scopes attach the registrations issued by the submitting host. */
  constructor(
    private readonly worker = false,
    private readonly blocking = false,
  ) {}

  /** Whether the scope has any live registrations. */
  get hasParticipants() {
    return this.participants.size > 0
  }

  /** Roll back a rejected mailbox admission without revoking earlier actor calls. @internal */
  admit<T>(prepare: (reserve: (descriptor: GraphDescriptor) => void) => T): T {
    const rollback: (() => void)[] = []
    try {
      return prepare((descriptor) => this.reserve(descriptor, rollback))
    } catch (error) {
      for (const undo of rollback.reverse()) undo()
      throw error
    }
  }

  /** Keep the local view pinned until the worker has finished using the grant. @internal */
  reserve = (descriptor: GraphDescriptor, rollback?: (() => void)[]) => {
    const context = hosts.get(descriptor.buffer)
    if (this.worker || this.released || !context || context.arena.id !== descriptor.id) {
      throw new ReferenceError('Cannot forward a closed or remote graph')
    }
    context.check()
    let participant = this.participants.get(descriptor.id)
    if (!participant) {
      const owner = context.arena.reserveOwner()
      participant = { context, owner, pinned: new Set() }
      this.participants.set(descriptor.id, participant)
      context.outstanding++
      rollback?.push(() => {
        this.participants.delete(descriptor.id)
        context.outstanding--
        context.arena.retire(owner)
      })
    }
    if (participant.context !== context) throw new TypeError('Conflicting graph registration')
    descriptor.owner = participant.owner
    const pinned = participant.pinned
    // Every local input, including a capture, already has a pin from wrap().
    const view = context.cached(descriptor)
    if (!view) throw new ReferenceError('Expired graph input')
    if (!pinned.has(view)) {
      pinned.add(view)
      rollback?.push(() => pinned.delete(view))
    }
  }

  /** Wait for a contended pin without replaying the handler. @internal */
  async decode<T>(fn: () => T, signal?: AbortSignal): Promise<T> {
    const deadline = performance.now() + 5000
    for (;;) {
      if (this.released) throw new ReferenceError('Expired graph scope')
      signal?.throwIfAborted()
      try {
        decoding.push(this)
        try {
          return fn()
        } finally {
          decoding.pop()
        }
      } catch (error) {
        if (!(error instanceof PinContention) || performance.now() >= deadline) {
          throw error instanceof PinContention ? error.cause : error
        }
        const { words, held } = error
        if (held > 0) await waitForWord(words, gateIndex, held, signal)
      }
    }
  }

  /** Validate and intern one received node. @internal */
  restore(descriptor: GraphDescriptor) {
    const { id, owner, buffer, slot, generation } = descriptor
    let participant = this.participants.get(id)
    if (Arena.identify(buffer) !== id) throw new TypeError('Invalid graph registration')
    if (!participant && this.worker) {
      const arena = Arena.attach(buffer, owner, this.blocking)
      participant = { context: new GraphContext(arena, false), owner, pinned: new Set() }
      this.participants.set(id, participant)
    }
    if (!participant || participant.owner !== owner) {
      throw new TypeError('Unregistered graph result')
    }
    const { context } = participant
    const ref = { slot, generation }
    const cached = context.cached(ref)
    if (cached) return cached
    try {
      return context.run(false, () => context.wrap(ref))
    } catch (error) {
      if (error instanceof Error && error.name === 'BusyError') {
        throw new PinContention(context.arena, error)
      }
      throw error
    }
  }

  /** Revoke worker views or retire host reservations after confirmed settlement or exit. */
  release = (reason: 'cancelled' | 'settled' | 'terminated' | 'lost' = 'settled') => {
    if (this.released) return
    this.released = true
    for (const { context, owner } of this.participants.values()) {
      if (this.worker) {
        context.revoke()
      } else {
        context.outstanding--
        if (reason === 'lost') context.arena.poison()
        else context.arena.retire(owner)
      }
    }
    this.participants.clear()
  }
}

/** Restore only descriptors inside an active, trusted RPC decode scope. @experimental */
export function restoreGraph(descriptor: GraphDescriptor): object {
  const scope = decoding.at(-1)
  if (
    !scope ||
    !descriptor ||
    typeof descriptor !== 'object' ||
    dataValue(descriptor, 'kind') !== 'threadly:graph' ||
    dataValue(descriptor, 'version') !== 1 ||
    typeof dataValue(descriptor, 'id') !== 'string'
  ) {
    throw new TypeError('Invalid graph descriptor')
  }
  fixedBufferLength(dataValue(descriptor, 'buffer'))
  for (const key of ['owner', 'slot', 'generation'] as const) {
    const n = dataValue(descriptor, key)
    if (
      typeof n !== 'number' ||
      !Number.isSafeInteger(n) ||
      n < (key === 'slot' ? 0 : 1) ||
      n > 0xffffffff
    ) {
      throw new TypeError('Invalid graph reference')
    }
  }
  return scope.restore(descriptor)
}
