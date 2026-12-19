import { afterEach, expect, test, vi } from 'vitest'
import { Worker } from 'node:worker_threads'
import { compareLifetimes } from '../../benchmarks/heap/lifetime'
import {
  allocateBlock,
  appendPlayer,
  createHeap,
  createPlayers,
  createRoot,
  freeBlock,
  inspectBlocks,
  metrics,
  poisonAfterConfirmedExit,
  prototypeLayout,
  readBlock,
  readPlayers,
  readRoot,
  resizeRoot,
  writeBlock,
  type HeapHandle,
} from '../../benchmarks/heap/shared-heap'
import { randomFrom, type WorkerJob } from '../../benchmarks/heap/workload'

const workerUrl = new URL('../../benchmarks/heap/worker.ts', import.meta.url)
const workers = new Set<Worker>()

afterEach(async () => {
  await Promise.all([...workers].map((worker) => worker.terminate()))
  workers.clear()
})

function startWorker(workerData: WorkerJob) {
  const worker = new Worker(workerUrl, { workerData, execArgv: ['--experimental-strip-types'] })
  workers.add(worker)
  const queue: Record<string, unknown>[] = []
  const waiters: PromiseWithResolvers<Record<string, unknown>>[] = []
  let failure: Error | undefined
  const fail = (error: Error) => {
    failure = error
    for (const waiter of waiters.splice(0)) waiter.reject(error)
  }
  worker.on('error', fail)
  worker.on('exit', (code) => fail(new Error(`Heap test worker exited with code ${code}`)))
  worker.on('message', (message: Record<string, unknown>) => {
    const waiter = waiters.shift()
    if (waiter) waiter.resolve(message)
    else queue.push(message)
  })
  return {
    worker,
    next(): Promise<Record<string, unknown>> {
      const message = queue.shift()
      if (message) return Promise.resolve(message)
      if (failure) return Promise.reject(failure)
      const waiter = Promise.withResolvers<Record<string, unknown>>()
      waiters.push(waiter)
      return waiter.promise
    },
  }
}

function signalGate(buffer: SharedArrayBuffer, index = 0): void {
  const gate = new Int32Array(buffer)
  Atomics.store(gate, index, 1)
  Atomics.notify(gate, index)
}

async function doneMessage(next: () => Promise<Record<string, unknown>>) {
  const message = await next()
  if (message.type === 'error') throw new Error(String(message.message))
  expect(message.type).toBe('done')
  return message
}

test('coalescing first-fit recovers an extent that the arena cannot reuse', () => {
  const arena = createHeap(4096, 'arena')
  const arenaBlocks = [1000, 1000, 1000, 1000].map((size) => allocateBlock(arena, size))
  freeBlock(arena, arenaBlocks[0]!)
  freeBlock(arena, arenaBlocks[1]!)
  expect(() => allocateBlock(arena, 1800)).toThrow('out of memory')

  const freeList = createHeap(4096, 'free-list')
  const freeListBlocks = [1000, 1000, 1000, 1000].map((size) => allocateBlock(freeList, size))
  freeBlock(freeList, freeListBlocks[0]!)
  freeBlock(freeList, freeListBlocks[1]!)
  expect(() => allocateBlock(freeList, 1800)).not.toThrow()
  expect(metrics(freeList)).toMatchObject({ strategy: 'free-list', liveBlocks: 3, freeBytes: 296 })
})

test('forced payload reuse changes generation and rejects stale handles', () => {
  const heap = createHeap(256, 'free-list')
  const old = allocateBlock(heap, 16)
  writeBlock(heap, old, Uint8Array.of(1, 2, 3, 4))
  freeBlock(heap, old)
  const reused = allocateBlock(heap, 16)
  expect(reused.slot).toBe(old.slot)
  expect(reused.generation).not.toBe(old.generation)
  expect(() => readBlock(heap, old)).toThrow('Stale heap handle')
  expect([...readBlock(heap, reused)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
})

test('exhausted generations retire the slot and foreign heap handles cannot resolve', () => {
  const heap = createHeap(256, 'free-list')
  const original = allocateBlock(heap, 16)
  freeBlock(heap, original)
  const words = new Int32Array(heap)
  Atomics.store(words, prototypeLayout.BLOCK_BASE + original.slot * 4 + 2, -2)
  const last = allocateBlock(heap, 16)
  expect(last).toMatchObject({ slot: original.slot, generation: 0xffffffff })
  freeBlock(heap, last)
  const reused = allocateBlock(heap, 16)
  expect(reused.slot).not.toBe(last.slot)
  expect(() => readBlock(heap, original)).toThrow('Stale heap handle')
  expect(() => readBlock(heap, last)).toThrow('Stale heap handle')

  const other = createHeap(256, 'free-list')
  const foreign = allocateBlock(other, 16)
  expect(() => readBlock(heap, foreign)).toThrow('another heap')
})

test('resize failure preserves the root; successful resize publishes the replacement', () => {
  const heap = createHeap(128, 'free-list')
  const root = createRoot(heap, [7, 11])
  expect(() => freeBlock(heap, root)).toThrow('published heap root')
  expect(() => writeBlock(heap, root, Uint8Array.of(0))).toThrow('published heap root')
  const full = allocateBlock(heap, 120)
  expect(() => resizeRoot(heap, 40)).toThrow('out of memory')
  expect([...readRoot(heap)]).toEqual([7, 11])
  freeBlock(heap, full)
  resizeRoot(heap, 10)
  expect([...readRoot(heap)]).toEqual([7, 11, 0, 0, 0, 0, 0, 0, 0, 0])
  expect(() => readBlock(heap, root)).toThrow('Stale heap handle')
})

test('real workers retain root updates across concurrent increments and resize', async () => {
  const heap = createHeap(8192, 'free-list')
  createRoot(heap, [0])
  const incrementers = Array.from({ length: 4 }, (_, index) =>
    startWorker({
      buffer: heap,
      token: index + 2,
      action: 'increment',
      count: 250,
    }),
  )
  const resizer = startWorker({ buffer: heap, token: 9, action: 'resize', length: 8 })
  await Promise.all(
    incrementers.map(async ({ next }) => {
      expect((await next()).type).toBe('started')
      await doneMessage(next)
    }),
  )
  await doneMessage(resizer.next)
  expect([...readRoot(heap)]).toEqual([1000, 0, 0, 0, 0, 0, 0, 0])
  expect(metrics(heap).poisoned).toBe(false)
})

test('confirmed owner death poisons the heap and wakes a real worker waiter', async () => {
  const heap = createHeap(256, 'free-list')
  createRoot(heap, [0])
  const owner = startWorker({ buffer: heap, token: 31, action: 'hold-lock' })
  expect((await owner.next()).type).toBe('locked')

  const waiter = startWorker({ buffer: heap, token: 32, action: 'increment', count: 1 })
  expect((await waiter.next()).type).toBe('started')
  expect(poisonAfterConfirmedExit(heap, 32)).toBe(false)
  await owner.worker.terminate()
  workers.delete(owner.worker)
  expect(poisonAfterConfirmedExit(heap, 31)).toBe(true)

  const failed = await waiter.next()
  expect(failed).toMatchObject({ type: 'error', message: 'Heap is poisoned after owner death' })
  expect(() => readRoot(heap)).toThrow('poisoned')
  expect(() => metrics(heap)).toThrow('poisoned')
})

test.each(['arena', 'free-list'] as const)(
  'seeded allocations match a byte occupancy model for %s',
  (strategy) => {
    const capacity = 1_024
    const heap = createHeap(capacity, strategy)
    const model = new Uint8Array(capacity)
    const random = randomFrom(0x746872)
    const live: Array<{ handle: HeapHandle; start: number; length: number; marker: number }> = []
    const stale: HeapHandle[] = []
    for (let step = 0; step < 400; step++) {
      if (live.length && (live.length >= 24 || (random() >>> 16) % 3 === 0)) {
        const [old] = live.splice(random() % live.length, 1)
        freeBlock(heap, old!.handle)
        stale.push(old!.handle)
        if (strategy === 'free-list') model.fill(0, old!.start, old!.start + old!.length)
      } else {
        const length = 4 * (1 + (random() % 32))
        let start = 0
        while (start + length <= capacity && model.subarray(start, start + length).includes(1)) {
          start += 4
        }
        if (start + length > capacity) {
          expect(() => allocateBlock(heap, length)).toThrow('out of memory')
        } else {
          const handle = allocateBlock(heap, length)
          const marker = 1 + (step % 255)
          writeBlock(heap, handle, new Uint8Array(length).fill(marker))
          model.fill(1, start, start + length)
          live.push({ handle, start, length, marker })
        }
      }

      expect(inspectBlocks(heap)).toEqual(
        live
          .map(({ handle, start, length }) => ({ handle, start, length }))
          .sort((a, b) => a.start - b.start),
      )
      for (const { handle, marker } of live) {
        expect(readBlock(heap, handle).every((byte) => byte === marker)).toBe(true)
      }
      if (stale.length) {
        const handle = stale[random() % stale.length]!
        expect(() => readBlock(heap, handle)).toThrow('Stale heap handle')
      }
    }
    for (const { handle } of live) freeBlock(heap, handle)
    expect(inspectBlocks(heap)).toEqual([])
    if (strategy === 'free-list') {
      expect(metrics(heap)).toMatchObject({
        freeBytes: capacity,
        largestFreeExtent: capacity,
        extentCount: 1,
      })
    }
  },
)

test('contending allocators preserve their payloads and recover one free extent', async () => {
  const capacity = 16_384
  const heap = createHeap(capacity, 'free-list')
  const gate = new SharedArrayBuffer(4)
  const owner = startWorker({ buffer: heap, token: 21, action: 'hold-lock', gate })
  expect((await owner.next()).type).toBe('locked')
  const peers = Array.from({ length: 4 }, (_, index) =>
    startWorker({
      buffer: heap,
      token: index + 2,
      action: 'allocate',
      count: 400,
      seed: 0x746872 + index,
    }),
  )
  for (const peer of peers) expect((await peer.next()).type).toBe('started')
  const words = new Int32Array(heap)
  await vi.waitFor(() => expect(Atomics.load(words, prototypeLayout.CONTENDED)).toBeGreaterThan(0))
  signalGate(gate)
  await doneMessage(owner.next)
  for (const peer of peers) {
    const result = await doneMessage(peer.next)
    expect(result.allocations).toBeGreaterThan(0)
  }
  expect(inspectBlocks(heap)).toEqual([])
  const measured = metrics(heap)
  expect(measured.contendedAttempts).toBeGreaterThan(0)
  expect(measured).toMatchObject({
    freeBytes: capacity,
    largestFreeExtent: capacity,
    extentCount: 1,
  })
})

test('dynamic player publication is atomic across allocation failure and concurrent readers', async () => {
  const small = createHeap(64, 'free-list')
  createPlayers(small, { id: 1, score: -1 })
  const filler = allocateBlock(small, 56)
  expect(() => appendPlayer(small, { id: 2, score: -2 })).toThrow('out of memory')
  expect(readPlayers(small)).toEqual([{ id: 1, score: -1 }])
  freeBlock(small, filler)
  appendPlayer(small, { id: 2, score: -2 })
  expect(readPlayers(small)).toHaveLength(2)
  expect(() => readRoot(small)).toThrow('root kind')

  const heap = createHeap(4_096, 'free-list')
  const first = createPlayers(heap, { id: 1, score: -1 })
  const gate = new SharedArrayBuffer(8)
  const readers = [2, 3].map((token) =>
    startWorker({
      buffer: heap,
      token,
      action: 'players',
      count: 500,
      gate,
    }),
  )
  for (const reader of readers) expect((await reader.next()).type).toBe('started')
  for (let id = 2; id <= 30; id++) appendPlayer(heap, { id, score: -id })
  signalGate(gate)
  for (const reader of readers) {
    expect(await reader.next()).toEqual({ type: 'observed', length: 30 })
  }
  signalGate(gate, 1)
  for (let id = 31; id <= 60; id++) appendPlayer(heap, { id, score: -id })
  for (const reader of readers) {
    const snapshot = await doneMessage(reader.next)
    expect(snapshot.first).toEqual([{ id: 1, score: -1 }])
  }
  expect(readPlayers(heap)).toEqual(
    Array.from({ length: 60 }, (_, index) => ({
      id: index + 1,
      score: -(index + 1),
    })),
  )
  expect(() => readBlock(heap, first)).toThrow('Stale heap handle')
  expect(metrics(heap).liveBlocks).toBe(1)
})

test('a queued worker handle is stale after its root moves and the slot is reused', async () => {
  const heap = createHeap(256, 'free-list')
  const old = createRoot(heap, [23, 42])
  const gate = new SharedArrayBuffer(4)
  const queued = startWorker({ buffer: heap, token: 2, action: 'read-block', handle: old, gate })
  expect((await queued.next()).type).toBe('started')
  resizeRoot(heap, 4)
  const reused = allocateBlock(heap, 8)
  expect(reused.slot).toBe(old.slot)
  signalGate(gate)
  expect(await queued.next()).toMatchObject({ type: 'error', message: 'Stale heap handle' })
  expect([...readRoot(heap)]).toEqual([23, 42, 0, 0])
})

test('lifetime models distinguish cycles, queued roots and confirmed reader exit', () => {
  const graph = new Map([
    ['root', ['child']],
    ['child', []],
    ['queued', ['payload']],
    ['payload', []],
    ['a', ['b']],
    ['b', ['a']],
  ])
  expect(
    compareLifetimes(graph, ['root'], ['queued'], 2, [{ epoch: 1, exitConfirmed: false }]),
  ).toEqual({
    rootsOnly: ['child', 'root'],
    referenceCounting: ['a', 'b', 'child', 'payload', 'queued', 'root'],
    tracing: ['child', 'payload', 'queued', 'root'],
    epochReusable: [],
    arenaReusable: [],
  })
  const afterExit = compareLifetimes(graph, ['root'], [], 2, [{ epoch: 1, exitConfirmed: true }])
  expect(afterExit.referenceCounting).toEqual(['a', 'b', 'child', 'root'])
  expect(afterExit.epochReusable).toEqual(['a', 'b', 'payload', 'queued'])
  expect(compareLifetimes(graph, [], [], 2, []).arenaReusable).toEqual([...graph.keys()].sort())
})
