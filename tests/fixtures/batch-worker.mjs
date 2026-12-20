import { register, transferResult } from '@threadlyjs/core'

let last
let count = 0

register({
  move(bytes) {
    last = bytes
    transferResult(bytes.buffer)
    return { bytes, alias: bytes.subarray(0) }
  },
  invalid(duplicate) {
    last = new Uint8Array(4)
    transferResult(last.buffer)
    if (duplicate) transferResult(last.buffer)
    return duplicate ? last : null
  },
  remaining: () => last.byteLength,
  step(value) {
    if (value < 0) throw new RangeError('negative')
    count += value
    return count
  },
})
