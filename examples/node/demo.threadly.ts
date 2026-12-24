import { actor, atomic, fixed, shutdown, thread } from '@threadlyjs/core'

const add = thread((a: number, b: number) => a + b)
const fib = thread(function fibonacci(n: number): number {
  return n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2)
})
const state = fixed({ count: 'i32' })
const increment = thread(() => atomic.add(state, 'count', 1))

class Counter {
  #value = 0
  next() {
    return ++this.#value
  }
}

const counter = await actor(Counter)
try {
  const sum = await add(10, 20)
  const sequence = await Promise.all([fib(10), fib(11), fib(12)])
  await Promise.all([increment(), increment()])
  const next = await counter.next()
  console.log(JSON.stringify({ sum, sequence, count: state.count, next }))
} finally {
  await Promise.all([counter.dispose(), shutdown()])
}
