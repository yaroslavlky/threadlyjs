import { aligned, freeIndex, tailIndex } from './arena-layout.js'

export function arenaError(name: string, message: string): Error {
  const error = new Error(message)
  error.name = name
  return error
}

/** Undo touched words and body ranges in reverse order while still holding the gate. */
export class ArenaEdits {
  readonly #rollback: Array<() => void> = []
  changed = false

  constructor(
    private readonly words: Uint32Array<SharedArrayBuffer>,
    private readonly bytes: Uint8Array<SharedArrayBuffer>,
  ) {}

  word(index: number, value: number): void {
    const before = this.words[index]!
    if (before === value) return
    this.#rollback.push(() => {
      this.words[index] = before
    })
    this.words[index] = value
  }

  body(offset: number, length: number): Uint8Array<SharedArrayBuffer> {
    const body = this.bytes.subarray(offset, offset + length)
    const before = body.slice()
    this.#rollback.push(() => body.set(before))
    return body
  }

  onRollback(undo: () => void) {
    this.#rollback.push(undo)
  }

  rollback(): void {
    for (let index = this.#rollback.length - 1; index >= 0; index--) {
      this.#rollback[index]!()
    }
  }
}

export class ArenaSpace {
  constructor(
    private readonly words: Uint32Array<SharedArrayBuffer>,
    private readonly start: number,
    private readonly end: number,
    private readonly corrupt: (message: string) => never,
  ) {}

  get tail(): number {
    const tail = this.words[tailIndex]!
    if (tail < this.start || tail > this.end || tail % 8 !== 0) {
      this.corrupt('Invalid arena bump offset')
    }
    return tail
  }

  checkRange(offset: number, capacity: number, tail = this.tail): void {
    if (
      offset < this.start ||
      offset % 8 !== 0 ||
      capacity < 8 ||
      capacity % 8 !== 0 ||
      capacity > tail - offset
    ) {
      this.corrupt('Arena block exceeds its storage range')
    }
  }

  #extent(offset: number, tail: number): { capacity: number; next: number } {
    this.checkRange(offset, 8, tail)
    const capacity = this.words[offset / 4]!
    const next = this.words[offset / 4 + 1]!
    this.checkRange(offset, capacity, tail)
    if (next !== 0) {
      this.checkRange(next, 8, tail)
      if (next <= offset + capacity) {
        this.corrupt('Arena free extents are not ordered and disjoint')
      }
    }
    return { capacity, next }
  }

  allocate(edits: ArenaEdits, size: number): { offset: number; capacity: number } {
    const capacity = Math.max(8, aligned(size))
    const tail = this.tail
    let link = freeIndex
    let offset = this.words[link]!

    while (offset !== 0) {
      const extent = this.#extent(offset, tail)
      if (extent.capacity >= capacity) {
        const rest = extent.capacity - capacity
        if (rest === 0) {
          edits.word(link, extent.next)
        } else {
          const split = offset + capacity
          edits.word(split / 4, rest)
          edits.word(split / 4 + 1, extent.next)
          edits.word(link, split)
        }
        return { offset, capacity }
      }
      link = offset / 4 + 1
      offset = extent.next
    }

    if (capacity > this.end - tail) {
      throw arenaError('CapacityError', `No arena extent can supply ${size} bytes`)
    }

    edits.word(tailIndex, tail + capacity)
    return { offset: tail, capacity }
  }

  release(edits: ArenaEdits, offset: number, capacity: number): void {
    const tail = this.tail
    this.checkRange(offset, capacity, tail)
    let link = freeIndex
    let previousLink = freeIndex
    let previousOffset = 0
    let previousCapacity = 0
    let next = this.words[link]!

    while (next !== 0 && next < offset) {
      const extent = this.#extent(next, tail)
      previousLink = link
      previousOffset = next
      previousCapacity = extent.capacity
      link = next / 4 + 1
      next = extent.next
    }

    const end = offset + capacity
    if (previousOffset + previousCapacity > offset || (next !== 0 && end > next)) {
      this.corrupt('Arena block overlaps a free extent')
    }
    if (next !== 0 && end === next) {
      const extent = this.#extent(next, tail)
      capacity += extent.capacity
      next = extent.next
    }
    if (previousOffset !== 0 && previousOffset + previousCapacity === offset) {
      offset = previousOffset
      capacity += previousCapacity
      link = previousLink
    }

    if (offset + capacity === tail) {
      // A suffix needs no extent header; make it available to the bump allocator.
      edits.word(link, 0)
      edits.word(tailIndex, offset)
      return
    }

    edits.word(link, offset)
    edits.word(offset / 4, capacity)
    edits.word(offset / 4 + 1, next)
  }

  rebuild(edits: ArenaEdits, live: Array<{ offset: number; capacity: number }>): void {
    const tail = this.tail
    let previousEnd = this.start
    let link = freeIndex
    for (const { offset, capacity } of live.sort((a, b) => a.offset - b.offset)) {
      this.checkRange(offset, capacity, tail)
      if (offset < previousEnd) this.corrupt('Arena live blocks overlap')
      if (offset > previousEnd) {
        edits.word(link, previousEnd)
        edits.word(previousEnd / 4, offset - previousEnd)
        link = previousEnd / 4 + 1
      }
      previousEnd = offset + capacity
    }
    edits.word(link, 0)
    edits.word(tailIndex, previousEnd)
  }
}
