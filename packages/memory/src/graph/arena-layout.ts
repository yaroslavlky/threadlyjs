import { fixedBufferLength, requireSharing } from '../layout.js'

const magic = 0x544c4752
const abi = 1
const endian = 0x01020304
const headerBytes = 128
export const ownerCount = 256
export const slotWords = 8
export const pinWords = 4
export const maxUint32 = 0xffffffff

export const gateIndex = 16
export const versionIndex = 17
export const tailIndex = 18
export const freeIndex = 19
export const freeSlotIndex = 20
export const issuedPinIndex = 21
export const gateWaitersIndex = 22

export const slotGeneration = 0
export const slotTag = 1
export const slotBody = 2
export const slotSize = 3
export const slotCapacity = 4
export const slotIssued = 5
export const slotNext = 6

export function aligned(bytes: number): number {
  return Math.ceil(bytes / 8) * 8
}

function geometry(capacity: number) {
  const slots = Math.min(16384, Math.max(16, Math.ceil(capacity / 64))) + 1
  const pins = Math.min(16384, Math.max(32, Math.ceil(capacity / 64)))
  const ownersAt = headerBytes
  const pinsAt = ownersAt + ownerCount * 4
  const slotsAt = pinsAt + pins * pinWords * 4
  const bodiesAt = aligned(slotsAt + slots * slotWords * 4)
  return { slots, pins, ownersAt, pinsAt, slotsAt, bodiesAt }
}

export function newArenaBuffer(capacity: number): SharedArrayBuffer {
  requireSharing()
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > maxUint32) {
    throw new RangeError('Expected a positive arena byte capacity below 4 GiB')
  }

  const { slots, pins, ownersAt, pinsAt, slotsAt, bodiesAt } = geometry(capacity)
  const length = bodiesAt + aligned(capacity)
  if (length > maxUint32) throw new RangeError('Arena including metadata must be below 4 GiB')

  const buffer = new SharedArrayBuffer(length)
  const words = new Uint32Array(buffer)
  words.set([magic, abi, 0, capacity])
  // The ID correlates trusted descriptors; it is not an authorization credential.
  words.set(crypto.getRandomValues(new Uint32Array(4)), 4)
  words.set([ownersAt, ownerCount, pinsAt, pins, slotsAt, slots, bodiesAt, endian], 8)
  words[tailIndex] = bodiesAt
  words[freeSlotIndex] = 1
  for (let slot = 1; slot < slots - 1; slot++) {
    words[slotsAt / 4 + slot * slotWords + slotNext] = slot + 1
  }

  return buffer
}

export function openArenaLayout(buffer: SharedArrayBuffer) {
  requireSharing()
  const length = fixedBufferLength(buffer)
  if (length < headerBytes || length > maxUint32 || length % 8 !== 0) {
    throw new TypeError('Invalid shared graph arena length')
  }

  // Geometry is immutable. Reconstruct the one supported layout instead of trusting offsets.
  const header = new Uint32Array(buffer, 0, 16).slice()
  const capacity = header[3]!
  const { slots, pins, ownersAt, pinsAt, slotsAt, bodiesAt } = geometry(capacity)
  if (
    header[0] !== magic ||
    header[1] !== abi ||
    header[2] !== 0 ||
    capacity === 0 ||
    header[8] !== ownersAt ||
    header[9] !== ownerCount ||
    header[10] !== pinsAt ||
    header[11] !== pins ||
    header[12] !== slotsAt ||
    header[13] !== slots ||
    header[14] !== bodiesAt ||
    header[15] !== endian ||
    length !== bodiesAt + aligned(capacity)
  ) {
    throw new TypeError('Invalid shared graph arena header')
  }

  const id = Array.from(header.subarray(4, 8), (word) => word.toString(16).padStart(8, '0')).join(
    '',
  )
  return {
    id,
    slots,
    pins,
    ownersAt: ownersAt / 4,
    pinsAt: pinsAt / 4,
    slotsAt: slotsAt / 4,
    bodiesAt,
    length,
  }
}
