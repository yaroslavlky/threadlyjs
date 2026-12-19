import { register } from '@threadlyjs/core'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

class Counter {
  #value
  constructor(value) {
    if (value < 0) throw new RangeError('negative start')
    this.#value = value
  }
  async increment(wait = 0) {
    const next = this.#value + 1
    if (wait) await delay(wait)
    return (this.#value = next)
  }
  read({ value }) {
    return value
  }
  async fail() {
    throw new Error('call failed')
  }
  reset() {
    this.#value = 0
  }
  crash() {
    process.exit(1)
  }
}
register(
  {},
  {
    Counter: { ctor: Counter, methods: ['read', 'increment', 'fail', 'crash'] },
    Invalid: {
      ctor: class {
        then() {}
      },
      methods: ['then'],
    },
  },
)
