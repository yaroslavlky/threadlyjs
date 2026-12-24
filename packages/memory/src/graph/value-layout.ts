import type { Ref } from './arena.js'

export const Tag = {
  Undefined: 0,
  Null: 1,
  False: 2,
  True: 3,
  Number: 4,
  Int64: 5,
  BigInt: 6,
  String: 7,
  Record: 8,
  Array: 9,
  Map: 10,
  Set: 11,
  Date: 12,
  RegExp: 13,
  Buffer: 14,
  View: 15,
  Property: 19,
  ArrayPage: 20,
  BufferPage: 21,
} as const

export type Primitive = undefined | null | boolean | number | bigint | string
export type Cell = Exclude<Primitive, string> | Ref
export const pageLength = 32
export const bufferPageBytes = 4096
export const maxArrayLength = 0xffffffff
export const maxBigIntBits = 8 * 1024 * 1024

export function arrayIndex(key: string): number | undefined {
  const index = Number(key)
  if (Number.isInteger(index) && index >= 0 && index < maxArrayLength && String(index) === key) {
    return index
  }
  return undefined
}

export function sameCell(left: Cell, right: Cell): boolean {
  if (typeof left === 'object' && left !== null && typeof right === 'object' && right !== null) {
    return left.slot === right.slot && left.generation === right.generation
  }
  return left === right || (Number.isNaN(left) && Number.isNaN(right))
}

class Writer {
  private bytes = new Uint8Array(32)
  private view = new DataView(this.bytes.buffer)
  private offset = 0

  private reserve(size: number): number {
    const start = this.offset
    const end = start + size
    if (end > 0xffffffff) throw new RangeError('Graph value body exceeds maximum size')
    if (end > this.bytes.length) {
      const next = new Uint8Array(Math.max(end, Math.min(this.bytes.length * 2, 0xffffffff)))
      next.set(this.bytes)
      this.bytes = next
      this.view = new DataView(next.buffer)
    }
    this.offset = end
    return start
  }

  u8(value: number): void {
    const offset = this.reserve(1)
    this.view.setUint8(offset, value)
  }

  u32(value: number): void {
    const offset = this.reserve(4)
    this.view.setUint32(offset, value, true)
  }

  number(value: number): void {
    const offset = this.reserve(8)
    this.view.setFloat64(offset, value, true)
  }

  text(value: string): void {
    this.u32(value.length)
    const start = this.reserve(value.length * 2)
    for (let index = 0; index < value.length; index++) {
      this.view.setUint16(start + index * 2, value.charCodeAt(index), true)
    }
  }

  ref(value: Ref): void {
    this.u32(value.slot)
    this.u32(value.generation)
  }

  cell(value: Cell): void {
    if (value === undefined) {
      this.u8(Tag.Undefined)
    } else if (value === null) {
      this.u8(Tag.Null)
    } else if (value === false) {
      this.u8(Tag.False)
    } else if (value === true) {
      this.u8(Tag.True)
    } else if (typeof value === 'number') {
      this.u8(Tag.Number)
      this.number(value)
    } else if (typeof value === 'bigint') {
      this.u8(Tag.Int64)
      const offset = this.reserve(8)
      this.view.setBigInt64(offset, value, true)
    } else {
      this.u8(Tag.Record)
      this.ref(value)
    }
  }

  body(): Uint8Array<ArrayBuffer> {
    return this.bytes.subarray(0, this.offset)
  }
}

export function encode(write: (body: Writer) => void): Uint8Array<ArrayBuffer> {
  const writer = new Writer()
  write(writer)
  return writer.body()
}

export class Reader {
  private readonly view: DataView
  private offset = 0

  constructor(
    bytes: Uint8Array,
    private readonly resolve?: (ref: Ref) => Ref,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  private take(size: number): number {
    if (size > this.view.byteLength - this.offset) throw invalidBody()
    const start = this.offset
    this.offset += size
    return start
  }

  u8(): number {
    return this.view.getUint8(this.take(1))
  }

  u32(): number {
    return this.view.getUint32(this.take(4), true)
  }

  number(): number {
    return this.view.getFloat64(this.take(8), true)
  }

  text(): string {
    const count = this.u32()
    const start = this.take(count * 2)
    let value = ''
    const units: number[] = []
    for (let index = 0; index < count; index++) {
      units.push(this.view.getUint16(start + index * 2, true))
      if (units.length === 1024) {
        value += String.fromCharCode(...units)
        units.length = 0
      }
    }
    return value + String.fromCharCode(...units)
  }

  matchesText(value: string): boolean {
    const count = this.u32()
    const start = this.take(count * 2)
    if (count !== value.length) return false
    for (let index = 0; index < count; index++) {
      if (this.view.getUint16(start + index * 2, true) !== value.charCodeAt(index)) return false
    }
    return true
  }

  skipText(): void {
    this.take(this.u32() * 2)
  }

  ref(): Ref {
    const start = this.offset
    const slot = this.u32()
    const generation = this.u32()
    if (generation === 0) throw invalidBody()
    const original = { slot, generation }
    if (!this.resolve) return original
    const mapped = this.resolve(original)
    this.view.setUint32(start, mapped.slot, true)
    this.view.setUint32(start + 4, mapped.generation, true)
    return mapped
  }

  cell(): Cell {
    switch (this.u8()) {
      case Tag.Undefined:
        return undefined
      case Tag.Null:
        return null
      case Tag.False:
        return false
      case Tag.True:
        return true
      case Tag.Number:
        return this.number()
      case Tag.Int64:
        return this.view.getBigInt64(this.take(8), true)
      case Tag.Record:
        return this.ref()
      default:
        throw invalidBody()
    }
  }

  finish(): void {
    if (this.offset !== this.view.byteLength) throw invalidBody()
  }
}

export function encodeBigInt(value: bigint): Uint8Array {
  const hex = (value < 0n ? -value : value).toString(16)
  const count = Math.ceil(hex.length / 8)
  return encode((body) => {
    body.u8(value < 0n ? 1 : 0)
    body.u32(count)
    for (let end = hex.length; end > 0; end -= 8) {
      body.u32(Number.parseInt(hex.slice(Math.max(0, end - 8), end), 16))
    }
  })
}

function bigIntSize(body: Reader): [negative: number, count: number] {
  const negative = body.u8()
  const count = body.u32()
  if (negative > 1 || count === 0 || count > maxBigIntBits / 32) throw invalidBody()
  return [negative, count]
}

export function skipBigInt(body: Reader): void {
  const [, count] = bigIntSize(body)
  for (let index = 1; index < count; index++) body.u32()
  if (body.u32() === 0) throw invalidBody()
}

export function decodeBigInt(body: Reader): bigint {
  const [negative, count] = bigIntSize(body)
  const limbs: number[] = []
  for (let index = 0; index < count; index++) limbs.push(body.u32())
  const high = limbs.pop()
  if (!high) throw invalidBody()
  const hex =
    high.toString(16) +
    limbs
      .reverse()
      .map((limb) => limb.toString(16).padStart(8, '0'))
      .join('')
  const value = BigInt(`0x${hex}`)
  return negative ? -value : value
}

export function invalidBody(): TypeError {
  return new TypeError('Invalid shared graph value body')
}
