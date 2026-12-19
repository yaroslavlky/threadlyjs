export const tasks = {
  noop: () => 1,
  cpu({ iterations = 100_000, seed = 0x12345678 } = {}) {
    let value = seed | 0
    for (let i = 0; i < iterations; i++) {
      value ^= value << 13
      value ^= value >>> 17
      value ^= value << 5
    }
    return value | 0
  },
  bulk({ bytes }) {
    const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const output = new Uint8Array(source.length)
    for (let i = 0; i < source.length; i++) output[i] = source[i] ^ 0xff
    return output
  },
  counter({ buffer, increments }) {
    const counter = new Int32Array(buffer)
    for (let i = 0; i < increments; i++) Atomics.add(counter, 0, 1)
    return increments
  },
}
