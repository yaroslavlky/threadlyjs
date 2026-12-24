import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { Arena } from '../../packages/memory/src/graph/arena.js'
import type { Ref } from '../../packages/memory/src/graph/arena.js'

let workerModule: URL
const workers = new Set<Worker>()

beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['tests/memory/arena-worker.mjs'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  })
  workerModule = new URL(
    `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0]!.text).toString('base64')}`,
  )
})

afterEach(async () => {
  await Promise.all([...workers].map((worker) => worker.terminate()))
  workers.clear()
})

function start(arena: Arena, token: number, ref: Ref, action: 'pin' | 'hold' | 'read') {
  const control = new Int32Array(new SharedArrayBuffer(4))
  const worker = new Worker(workerModule, {
    workerData: { buffer: arena.buffer, token, ref, control: control.buffer, action },
  })
  workers.add(worker)
  return { worker, control }
}

function collect(arena: Arena): void {
  arena.run(true, () => arena.collect(() => []))
}

function read(arena: Arena, ref: Ref): number[] {
  return arena.run(false, () => [...arena.read(ref)])
}

function edge(ref: Ref): Uint8Array {
  const bytes = new Uint8Array(8)
  const data = new DataView(bytes.buffer)
  data.setUint32(0, ref.slot)
  data.setUint32(4, ref.generation)
  return bytes
}

function edges(tag: number, bytes: Uint8Array): Ref[] {
  if (tag !== 2) return []
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return [{ slot: data.getUint32(0), generation: data.getUint32(4) }]
}

test('commits atomically across a worker handoff and reports contention without entering', async () => {
  const arena = Arena.create(64)
  const ref = arena.run(true, () => arena.allocate(1, 1))
  const token = arena.reserveOwner()
  const { worker, control } = start(arena, token, ref, 'hold')
  await expect(once(worker, 'message')).resolves.toEqual(['holding'])

  let entered = false
  expect(() =>
    arena.run(false, () => {
      entered = true
    }),
  ).toThrow(expect.objectContaining({ name: 'BusyError' }))
  expect(entered).toBe(false)
  const blocked = start(arena, arena.reserveOwner(), ref, 'read')
  await expect(once(blocked.worker, 'message')).resolves.toEqual(['BusyError'])
  expect(arena.version).toBe(1)

  const committed = once(worker, 'message')
  Atomics.store(control, 0, 1)
  Atomics.notify(control, 0)
  await expect(committed).resolves.toEqual(['committed'])
  expect(read(arena, ref)).toEqual([42])
  expect(arena.version).toBe(2)
  expect(() => Arena.attach(arena.buffer, token)).toThrow('not available')
})

test('a confirmed worker death while holding the gate permanently poisons the arena', async () => {
  const arena = Arena.create(64)
  const ref = arena.run(true, () => arena.allocate(1, 1))
  const owner = arena.reserveOwner()
  const { worker } = start(arena, owner, ref, 'hold')
  await expect(once(worker, 'message')).resolves.toEqual(['holding'])

  await worker.terminate()
  arena.retire(owner)

  expect(() => read(arena, ref)).toThrow(expect.objectContaining({ name: 'PoisonedError' }))
  expect(() => Arena.attach(arena.buffer)).toThrow(
    expect.objectContaining({ name: 'PoisonedError' }),
  )
})

test('retirement drops only the departed owner pins even while another owner holds the gate', async () => {
  const arena = Arena.create(64)
  const [departingRef, otherRef] = arena.run(true, () => {
    const departing = arena.allocate(1, 1)
    const other = arena.allocate(1, 1)
    arena.pin(other)
    return [departing, other] as const
  })
  const departingOwner = arena.reserveOwner()
  const departing = start(arena, departingOwner, departingRef, 'pin').worker
  const exit = once(departing, 'exit')
  await expect(once(departing, 'message')).resolves.toEqual(['pinned'])
  await expect(exit).resolves.toEqual([0])
  collect(arena)
  expect(read(arena, departingRef)).toEqual([0])

  const { worker, control } = start(arena, arena.reserveOwner(), otherRef, 'hold')
  await expect(once(worker, 'message')).resolves.toEqual(['holding'])
  arena.retire(departingOwner)
  const committed = once(worker, 'message')
  Atomics.store(control, 0, 1)
  Atomics.notify(control, 0)
  await committed

  collect(arena)
  expect(() => read(arena, departingRef)).toThrow('Stale')
  expect(read(arena, otherRef)).toEqual([42])
  expect(arena.version).toBe(2)
})

test('a failed batch restores bytes, directory and pin roots without reviving leaked references', () => {
  const arena = Arena.create(64)
  const ref = arena.run(true, () => {
    const root = arena.allocate(0, 8)
    arena.replace(
      root,
      Uint8Array.from({ length: 8 }, () => 7),
    )
    return root
  })
  const pin = arena.run(false, () => arena.pin(ref))
  let provisional: Ref | undefined
  let provisionalPin = 0

  expect(() =>
    arena.run(true, () => {
      arena.unpin(pin)
      provisional = arena.allocate(1, 8)
      provisionalPin = arena.pin(provisional)
      arena.replace(ref, Uint8Array.of(9))
      arena.allocate(2, 64)
    }),
  ).toThrow(expect.objectContaining({ name: 'CapacityError' }))
  expect(arena.version).toBe(1)
  collect(arena)
  expect(read(arena, ref)).toEqual(Array(8).fill(7))
  const next = arena.run(true, () => arena.allocate(1, 56))
  const nextPin = arena.run(false, () => arena.pin(next))
  expect(next.slot).toBe(provisional!.slot)
  expect(next.generation).toBeGreaterThan(provisional!.generation)
  expect(nextPin).toBeGreaterThan(provisionalPin)
  arena.run(false, () => arena.unpin(provisionalPin))
  collect(arena)

  expect(() => read(arena, provisional!)).toThrow('Stale')
  expect(read(arena, next)).toEqual(Array(56).fill(0))
  expect(arena.version).toBe(2)
})

test('a pin roots a detached cycle, then tracing reclaims and zeroes coalesced storage', () => {
  const arena = Arena.create(64)
  const { left, right, pin, later } = arena.run(true, () => {
    const left = arena.allocate(2, 16)
    const right = arena.allocate(2, 16)
    const later = arena.allocate(1, 24)
    arena.replace(left, edge(right))
    arena.replace(right, edge(left))
    arena.pin(later)
    return { left, right, pin: arena.pin(left), later }
  })
  arena.run(true, () => arena.collect(edges))
  expect(arena.run(false, () => arena.tag(right))).toBe(2)

  arena.run(true, () => {
    arena.unpin(pin)
    arena.collect(edges)
  })
  const reuse = arena.run(true, () => arena.allocate(1, 32))

  expect(read(arena, reuse)).toEqual(Array(32).fill(0))
  expect(read(arena, later)).toEqual(Array(24).fill(0))
  expect(() => read(arena, left)).toThrow('Stale')
  expect(() => read(arena, right)).toThrow('Stale')
  expect(arena.version).toBe(2)
})

test('replacement preserves refs, recovers holes and only publishes real changes', () => {
  const arena = Arena.create(64)
  const [first, second] = arena.run(true, () => {
    return [arena.allocate(5, 8), arena.allocate(6, 8)] as const
  })
  arena.run(true, () => arena.replace(first, new Uint8Array(16).fill(3)))
  arena.run(true, () => arena.replace(second, new Uint8Array(24).fill(4)))
  arena.run(true, () => arena.allocate(1, 16))
  const version = arena.version
  arena.run(true, () => arena.replace(first, new Uint8Array(16).fill(3)))

  expect(arena.version).toBe(version)
  expect(arena.run(false, () => arena.tag(first))).toBe(5)
  expect(read(arena, first)).toEqual(Array(16).fill(3))
  expect(read(arena, second)).toEqual(Array(24).fill(4))
})

test('arena rejects invalid layouts and poisons on a reachable dangling edge', () => {
  const arena = Arena.create(64)
  const copy = new SharedArrayBuffer(arena.buffer.byteLength)
  new Uint8Array(copy).set(new Uint8Array(arena.buffer))
  new Uint32Array(copy)[14] = 8
  expect(() => Arena.attach(copy)).toThrow('Invalid shared graph arena header')
  expect(() => Arena.attach(new SharedArrayBuffer(128, { maxByteLength: 256 }))).toThrow('fixed')
  expect(() => Arena.attach(new ArrayBuffer(128) as unknown as SharedArrayBuffer)).toThrow(
    TypeError,
  )
  const restored = Arena.attach(arena.buffer)
  expect(restored.id).toBe(arena.id)
  expect(Arena.identify(arena.buffer)).toBe(arena.id)
  expect(restored.token).not.toBe(arena.token)

  arena.run(true, () => {
    const ref = arena.allocate(2, 8)
    arena.replace(ref, edge({ slot: ref.slot + 1, generation: 1 }))
    arena.pin(ref)
  })
  expect(() => arena.run(true, () => arena.collect(edges))).toThrow('invalid arena graph')
  expect(() => restored.run(false, () => 0)).toThrow(
    expect.objectContaining({ name: 'PoisonedError' }),
  )
})

test('read gates cannot mutate bodies, while retirement invalidates a locally retained attachment', () => {
  const arena = Arena.create(64)
  const peer = Arena.attach(arena.buffer)
  expect(() => arena.run(false, () => arena.allocate(1, 8))).toThrow('appropriate gate')
  expect(() => arena.run(true, async () => 1)).toThrow('must be synchronous')

  arena.retire(peer.token)
  expect(() => peer.run(false, () => 0)).toThrow('retired')
  expect(arena.run(false, () => arena.version)).toBe(0)
})

test('rollback after collection and reuse restores original bodies and free space', () => {
  const arena = Arena.create(48)
  const { root, pin, other } = arena.run(true, () => {
    const root = arena.allocate(1, 16)
    const other = arena.allocate(1, 16)
    arena.replace(root, new Uint8Array(16).fill(17))
    arena.replace(other, new Uint8Array(16).fill(31))
    arena.pin(other)
    return { root, other, pin: arena.pin(root) }
  })

  expect(() =>
    arena.run(true, () => {
      arena.unpin(pin)
      arena.collect(() => [])
      const reuse = arena.allocate(1, 16)
      expect(reuse.slot).toBe(root.slot)
      arena.replace(reuse, new Uint8Array(16).fill(41))
      throw new Error('abort')
    }),
  ).toThrow('abort')

  expect(arena.version).toBe(1)
  collect(arena)
  expect(read(arena, root)).toEqual(Array(16).fill(17))
  expect(read(arena, other)).toEqual(Array(16).fill(31))
  const tail = arena.run(true, () => arena.allocate(1, 16))
  expect(read(arena, tail)).toEqual(Array(16).fill(0))
})

test('a reserved owner can root a queued ref without allowing token reuse', () => {
  const arena = Arena.create(64)
  const owner = arena.reserveOwner()
  const ref = arena.run(true, () => {
    const queued = arena.allocate(1, 8)
    arena.pin(queued, owner)
    return queued
  })
  collect(arena)
  expect(read(arena, ref)).toEqual(Array(8).fill(0))

  arena.retire(owner)
  const next = arena.reserveOwner()
  expect(next).not.toBe(owner)
  expect(() => Arena.attach(arena.buffer, owner)).toThrow('not available')
  expect(Arena.attach(arena.buffer, next).token).toBe(next)
  collect(arena)
  expect(() => read(arena, ref)).toThrow('Stale')
})
