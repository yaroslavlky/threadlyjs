const WORD_BYTES = 4
const HEADER_WORDS = 16
const BLOCK_COUNT = 32
const EXTENT_COUNT = BLOCK_COUNT + 1
const BLOCK_BASE = HEADER_WORDS
const EXTENT_BASE = BLOCK_BASE + BLOCK_COUNT * 4
const PAYLOAD_OFFSET = (EXTENT_BASE + EXTENT_COUNT * 2) * WORD_BYTES
const LOCK = 0
const POISON = 1
const CURSOR = 2
const ROOT_SLOT = 3
const ROOT_GENERATION = 4
const FREE_EXTENT_COUNT = 5
const MODE = 6
const CAPACITY = 7
const CONTENDED = 8
const KIND = 9
const ID_START = 10
const ID_WORDS = 4
const ARRAY_ROOT = 1
const PLAYER_ROOT = 2
const MAX_GENERATION = 0xffffffff

export type HeapStrategy = 'arena' | 'free-list'
export interface HeapHandle {
  heap: string
  slot: number
  generation: number
}
export interface HeapMetrics {
  strategy: HeapStrategy
  capacityBytes: number
  liveBlocks: number
  freeBytes: number
  largestFreeExtent: number
  extentCount: number
  liveBytes: number
  contendedAttempts: number
  poisoned: boolean
}

export function createHeap(capacityBytes: number, strategy: HeapStrategy): SharedArrayBuffer {
  if (
    !Number.isSafeInteger(capacityBytes) ||
    capacityBytes < WORD_BYTES ||
    capacityBytes > 0x7fffffff ||
    capacityBytes % WORD_BYTES
  ) {
    throw new RangeError('Capacity must be a positive multiple of four bytes')
  }
  if (strategy !== 'arena' && strategy !== 'free-list') throw new TypeError('Unknown heap strategy')
  const buffer = new SharedArrayBuffer(PAYLOAD_OFFSET + capacityBytes)
  const words = new Int32Array(buffer, 0, PAYLOAD_OFFSET / WORD_BYTES)
  Atomics.store(words, ROOT_SLOT, -1)
  Atomics.store(words, FREE_EXTENT_COUNT, strategy === 'free-list' ? 1 : 0)
  Atomics.store(words, MODE, strategy === 'arena' ? 0 : 1)
  Atomics.store(words, CAPACITY, capacityBytes)
  const identity = crypto.getRandomValues(new Int32Array(ID_WORDS))
  words.set(identity, ID_START)
  if (strategy === 'free-list') {
    writeExtent(words, 0, 0, capacityBytes)
  }
  return buffer
}

function wordsFor(buffer: SharedArrayBuffer): Int32Array<SharedArrayBuffer> {
  return new Int32Array(buffer, 0, PAYLOAD_OFFSET / WORD_BYTES)
}

function blockIndex(slot: number, field = 0): number {
  return BLOCK_BASE + slot * 4 + field
}

function extentIndex(slot: number, field = 0): number {
  return EXTENT_BASE + slot * 2 + field
}

function readExtent(words: Int32Array, slot: number): { start: number; length: number } {
  return { start: words[extentIndex(slot)]!, length: words[extentIndex(slot, 1)]! }
}

function writeExtent(words: Int32Array, slot: number, start: number, length: number): void {
  words[extentIndex(slot)] = start
  words[extentIndex(slot, 1)] = length
}

function lock(words: Int32Array, token: number): void {
  assertToken(token)
  while (true) {
    if (Atomics.load(words, POISON)) throw new Error('Heap is poisoned after owner death')
    const owner = Atomics.compareExchange(words, LOCK, 0, token)
    if (owner === 0) break
    if (owner === token) throw new Error('Heap lock is not reentrant')
    Atomics.add(words, CONTENDED, 1)
    Atomics.wait(words, LOCK, owner, 1000)
  }
}

function assertToken(token: number): void {
  if (!Number.isInteger(token) || token < 1 || token > 0x7fffffff) {
    throw new RangeError('Lock owner token must be a positive Int32')
  }
}

function unlock(words: Int32Array, token: number): void {
  if (Atomics.compareExchange(words, LOCK, token, 0) !== token) {
    throw new Error('Heap lock ownership was lost')
  }
  Atomics.notify(words, LOCK)
}

function withLock<T>(
  buffer: SharedArrayBuffer,
  token: number,
  operation: (words: Int32Array<SharedArrayBuffer>) => T,
): T {
  const words = wordsFor(buffer)
  lock(words, token)
  try {
    if (Atomics.load(words, POISON)) throw new Error('Heap is poisoned after owner death')
    return operation(words)
  } finally {
    unlock(words, token)
  }
}

function assertSize(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes % WORD_BYTES) {
    throw new RangeError('Block size must be a positive multiple of four bytes')
  }
}

function findFreeSlot(words: Int32Array): number {
  for (let slot = 0; slot < BLOCK_COUNT; slot++) {
    if (words[blockIndex(slot, 3)] === 0 && words[blockIndex(slot, 2)]! >>> 0 !== MAX_GENERATION)
      return slot
  }
  throw new RangeError('Heap block table is full or its generations are exhausted')
}

function heapId(words: Int32Array): string {
  let id = ''
  for (let index = ID_START; index < ID_START + ID_WORDS; index++) {
    id += (words[index]! >>> 0).toString(16).padStart(8, '0')
  }
  return id
}

function removeExtent(words: Int32Array, index: number, count: number): void {
  for (let at = index + 1; at < count; at++) {
    const next = readExtent(words, at)
    writeExtent(words, at - 1, next.start, next.length)
  }
  Atomics.store(words, FREE_EXTENT_COUNT, count - 1)
}

function allocateRange(words: Int32Array, bytes: number): number {
  if (Atomics.load(words, MODE) === 0) {
    const start = Atomics.load(words, CURSOR)
    const capacity = Atomics.load(words, CAPACITY)
    if (bytes > capacity - start) throw new RangeError('Heap out of memory')
    Atomics.store(words, CURSOR, start + bytes)
    return start
  }

  const count = Atomics.load(words, FREE_EXTENT_COUNT)
  for (let i = 0; i < count; i++) {
    const extent = readExtent(words, i)
    if (extent.length < bytes) continue
    const start = extent.start
    if (extent.length === bytes) {
      removeExtent(words, i, count)
    } else {
      writeExtent(words, i, extent.start + bytes, extent.length - bytes)
    }
    return start
  }
  throw new RangeError('Heap out of memory')
}

function freeRange(words: Int32Array, start: number, length: number): void {
  if (Atomics.load(words, MODE) === 0) return
  const count = Atomics.load(words, FREE_EXTENT_COUNT)
  let at = 0
  while (at < count && readExtent(words, at).start < start) at++
  const previous = at > 0 ? readExtent(words, at - 1) : undefined
  const next = at < count ? readExtent(words, at) : undefined
  if (previous && previous.start + previous.length === start) {
    if (next && start + length === next.start) {
      writeExtent(words, at - 1, previous.start, previous.length + length + next.length)
      removeExtent(words, at, count)
    } else {
      writeExtent(words, at - 1, previous.start, previous.length + length)
    }
    return
  }
  if (next && start + length === next.start) {
    writeExtent(words, at, start, length + next.length)
    return
  }
  if (count === EXTENT_COUNT) throw new RangeError('Heap free-extent table is full')
  for (let j = count; j > at; j--) {
    const previous = readExtent(words, j - 1)
    writeExtent(words, j, previous.start, previous.length)
  }
  writeExtent(words, at, start, length)
  Atomics.store(words, FREE_EXTENT_COUNT, count + 1)
}

function allocate(words: Int32Array<SharedArrayBuffer>, bytes: number): HeapHandle {
  assertSize(bytes)
  const slot = findFreeSlot(words)
  const start = allocateRange(words, bytes)
  bytesOf(words.buffer, start, bytes).fill(0)
  const generation = (words[blockIndex(slot, 2)]! >>> 0) + 1
  words[blockIndex(slot)] = start
  words[blockIndex(slot, 1)] = bytes
  words[blockIndex(slot, 2)] = generation | 0
  words[blockIndex(slot, 3)] = 1
  return { heap: heapId(words), slot, generation }
}

function resolve(words: Int32Array, handle: HeapHandle): { start: number; length: number } {
  if (!handle || !Number.isInteger(handle.slot) || handle.slot < 0 || handle.slot >= BLOCK_COUNT) {
    throw new Error('Invalid heap handle')
  }
  if (handle.heap !== heapId(words)) throw new Error('Heap handle belongs to another heap')
  if (
    words[blockIndex(handle.slot, 3)] !== 1 ||
    words[blockIndex(handle.slot, 2)]! >>> 0 !== handle.generation
  ) {
    throw new Error('Stale heap handle')
  }
  return {
    start: words[blockIndex(handle.slot)]!,
    length: words[blockIndex(handle.slot, 1)]!,
  }
}

function release(words: Int32Array, handle: HeapHandle): void {
  const block = resolve(words, handle)
  freeRange(words, block.start, block.length)
  words[blockIndex(handle.slot, 3)] = 0
}

function bytesOf(buffer: SharedArrayBuffer, start: number, length: number): Uint8Array {
  return new Uint8Array(buffer, PAYLOAD_OFFSET + start, length)
}

export function allocateBlock(buffer: SharedArrayBuffer, bytes: number, token = 1): HeapHandle {
  return withLock(buffer, token, (words) => allocate(words, bytes))
}

export function freeBlock(buffer: SharedArrayBuffer, handle: HeapHandle, token = 1): void {
  return withLock(buffer, token, (words) => {
    if (
      Atomics.load(words, ROOT_SLOT) === handle.slot &&
      Atomics.load(words, ROOT_GENERATION) >>> 0 === handle.generation
    ) {
      resolve(words, handle)
      throw new Error('Cannot free the published heap root')
    }
    release(words, handle)
  })
}

export function writeBlock(
  buffer: SharedArrayBuffer,
  handle: HeapHandle,
  bytes: Uint8Array,
  token = 1,
): void {
  return withLock(buffer, token, (words) => {
    const block = resolve(words, handle)
    if (Atomics.load(words, ROOT_SLOT) === handle.slot)
      throw new Error('Cannot overwrite the published heap root')
    if (bytes.byteLength > block.length) throw new RangeError('Write exceeds block size')
    bytesOf(buffer, block.start, block.length).fill(0)
    bytesOf(buffer, block.start, bytes.byteLength).set(bytes)
  })
}

export function readBlock(buffer: SharedArrayBuffer, handle: HeapHandle, token = 1): Uint8Array {
  return withLock(buffer, token, (words) => {
    const block = resolve(words, handle)
    return bytesOf(buffer, block.start, block.length).slice()
  })
}

export function createRoot(
  buffer: SharedArrayBuffer,
  values: ArrayLike<number>,
  token = 1,
): HeapHandle {
  return initializeRoot(buffer, snapshotValues(buffer, values), ARRAY_ROOT, token)
}

function snapshotValues(
  buffer: SharedArrayBuffer,
  input: ArrayLike<number>,
): Int32Array<ArrayBuffer> {
  const length = input.length
  const capacity = Atomics.load(wordsFor(buffer), CAPACITY)
  if (!Number.isSafeInteger(length) || length < 1 || length > capacity / WORD_BYTES) {
    throw new RangeError('Invalid heap root length')
  }
  const values = new Int32Array(length)
  values.set(input)
  return values
}

function initializeRoot(
  buffer: SharedArrayBuffer,
  values: Int32Array<ArrayBuffer>,
  kind: number,
  token: number,
): HeapHandle {
  return withLock(buffer, token, (words) => {
    if (Atomics.load(words, ROOT_SLOT) !== -1) throw new Error('Heap root already exists')
    const handle = allocate(words, values.byteLength)
    rootValues(buffer, resolve(words, handle)).set(values)
    Atomics.store(words, KIND, kind)
    Atomics.store(words, ROOT_SLOT, handle.slot)
    Atomics.store(words, ROOT_GENERATION, handle.generation | 0)
    return handle
  })
}

interface RootBlock extends HeapHandle {
  block: { start: number; length: number }
}

function currentRoot(words: Int32Array, kind: number): RootBlock {
  const slot = Atomics.load(words, ROOT_SLOT)
  if (slot < 0) throw new Error('Heap root is not initialized')
  if (Atomics.load(words, KIND) !== kind) throw new Error('Unexpected heap root kind')
  const handle = {
    heap: heapId(words),
    slot,
    generation: Atomics.load(words, ROOT_GENERATION) >>> 0,
  }
  return { ...handle, block: resolve(words, handle) }
}

function rootValues(
  buffer: SharedArrayBuffer,
  block: RootBlock['block'],
): Int32Array<SharedArrayBuffer> {
  return new Int32Array(buffer, PAYLOAD_OFFSET + block.start, block.length / WORD_BYTES)
}

export function readRoot(buffer: SharedArrayBuffer, token = 1): Int32Array {
  return withLock(buffer, token, (words) => {
    return rootValues(buffer, currentRoot(words, ARRAY_ROOT).block).slice()
  })
}

export function incrementRoot(buffer: SharedArrayBuffer, token = 1): number {
  return withLock(buffer, token, (words) => {
    const values = rootValues(buffer, currentRoot(words, ARRAY_ROOT).block)
    const next = (values[0]! + 1) | 0
    values[0] = next
    return next
  })
}

export function resizeRoot(buffer: SharedArrayBuffer, length: number, token = 1): HeapHandle {
  if (!Number.isSafeInteger(length)) throw new RangeError('Invalid heap root length')
  return withLock(buffer, token, (words) =>
    replaceRoot(words, currentRoot(words, ARRAY_ROOT), length * WORD_BYTES),
  )
}

function replaceRoot(
  words: Int32Array<SharedArrayBuffer>,
  old: RootBlock,
  bytes: number,
  append?: readonly [number, number],
): HeapHandle {
  const next = allocate(words, bytes)
  const nextValues = rootValues(words.buffer, resolve(words, next))
  const oldValues = rootValues(words.buffer, old.block)
  nextValues.set(oldValues.subarray(0, nextValues.length))
  if (append) nextValues.set(append, oldValues.length)
  Atomics.store(words, ROOT_SLOT, next.slot)
  Atomics.store(words, ROOT_GENERATION, next.generation | 0)
  release(words, old)
  return next
}

export interface Player {
  id: number
  score: number
}

function playerValues({ id, score }: Player): [number, number] {
  if (id !== (id | 0) || score !== (score | 0))
    throw new TypeError('Expected signed Int32 player fields')
  return [id, score]
}

export function createPlayers(buffer: SharedArrayBuffer, first: Player, token = 1): HeapHandle {
  return initializeRoot(buffer, Int32Array.from(playerValues(first)), PLAYER_ROOT, token)
}

export function appendPlayer(buffer: SharedArrayBuffer, player: Player, token = 1): HeapHandle {
  const entry = playerValues(player)
  return withLock(buffer, token, (words) => {
    const old = currentRoot(words, PLAYER_ROOT)
    return replaceRoot(words, old, old.block.length + 2 * WORD_BYTES, entry)
  })
}

export function readPlayers(buffer: SharedArrayBuffer, token = 1): Player[] {
  const values = withLock(buffer, token, (words) =>
    rootValues(buffer, currentRoot(words, PLAYER_ROOT).block).slice(),
  )
  const players: Player[] = []
  for (let index = 0; index < values.length; index += 2) {
    players.push({ id: values[index]!, score: values[index + 1]! })
  }
  return players
}

export function inspectBlocks(buffer: SharedArrayBuffer, token = 1) {
  return withLock(buffer, token, (words) => {
    const live: Array<{ handle: HeapHandle; start: number; length: number }> = []
    const heap = heapId(words)
    for (let slot = 0; slot < BLOCK_COUNT; slot++) {
      if (words[blockIndex(slot, 3)] !== 1) continue
      const handle = { heap, slot, generation: words[blockIndex(slot, 2)]! >>> 0 }
      live.push({ handle, start: words[blockIndex(slot)]!, length: words[blockIndex(slot, 1)]! })
    }
    return live.sort((a, b) => a.start - b.start)
  })
}

export function metrics(buffer: SharedArrayBuffer, token = 1): HeapMetrics {
  return withLock(buffer, token, (words) => {
    let liveBlocks = 0
    let liveBytes = 0
    for (let slot = 0; slot < BLOCK_COUNT; slot++) {
      if (words[blockIndex(slot, 3)] !== 1) continue
      liveBlocks++
      liveBytes += words[blockIndex(slot, 1)]!
    }
    const capacity = Atomics.load(words, CAPACITY)
    const count = Atomics.load(words, FREE_EXTENT_COUNT)
    const freeBytes =
      Atomics.load(words, MODE) === 0
        ? capacity - Atomics.load(words, CURSOR)
        : Array.from({ length: count }, (_, i) => readExtent(words, i).length).reduce(
            (a, b) => a + b,
            0,
          )
    const largestFreeExtent =
      Atomics.load(words, MODE) === 0
        ? freeBytes
        : Math.max(0, ...Array.from({ length: count }, (_, i) => readExtent(words, i).length))
    return {
      strategy: Atomics.load(words, MODE) === 0 ? 'arena' : 'free-list',
      capacityBytes: capacity,
      liveBlocks,
      liveBytes,
      freeBytes,
      largestFreeExtent,
      extentCount: Atomics.load(words, MODE) === 0 ? 0 : count,
      contendedAttempts: Atomics.load(words, CONTENDED) >>> 0,
      poisoned: Atomics.load(words, POISON) === 1,
    }
  })
}

export function poisonAfterConfirmedExit(buffer: SharedArrayBuffer, token: number): boolean {
  assertToken(token)
  const words = wordsFor(buffer)
  if (Atomics.compareExchange(words, LOCK, token, -1) !== token) return false
  Atomics.store(words, POISON, 1)
  Atomics.notify(words, LOCK)
  return true
}

export const prototypeLayout = Object.freeze({
  PAYLOAD_OFFSET,
  LOCK,
  POISON,
  CONTENDED,
  BLOCK_BASE,
  BLOCK_COUNT,
})
