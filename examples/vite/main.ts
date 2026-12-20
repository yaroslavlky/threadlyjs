import { actor, atomic, capabilities, shared, shutdown, thread } from '@threadlyjs/core'

const add = thread((a: number, b: number) => a + b)
const fib = thread(function fibonacci(n: number): number {
  return n <= 1 ? n : fibonacci(n - 1) + fibonacci(n - 2)
})
const sum = await add.run([10, 20], { timeoutMs: 10000 })
const sequence = await Promise.all([fib(10), fib(11), fib(12)])
const counter = await actor(
  class Counter {
    #value = 0
    next() {
      return ++this.#value
    }
  },
)
try {
  let progress = 'isolation required'
  let players: string[] | undefined
  if (capabilities().sharedMemory) {
    const state = shared({ count: 0 })
    const world = shared.json<{ players: string[] }>({ players: [] })
    const join = thread((name: string) => {
      world.update((draft) => {
        draft.players.push(name)
      })
      atomic.add(state, 'count', 1)
    })
    await Promise.all([join('Alex'), join('Sam')])
    players = world.read().players.sort()
    progress = String(state.count)
  }
  const next = await counter.next()
  document.querySelector('output')!.textContent = JSON.stringify({
    sum,
    sequence,
    progress,
    players,
    next,
  })
} finally {
  await Promise.all([counter.dispose(), shutdown()])
}
