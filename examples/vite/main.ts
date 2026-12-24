import { actor, atomic, capabilities, fixed, shared, shutdown, thread } from '@threadlyjs/core'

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
  let history: number[] | undefined
  let players: string[] | undefined
  if (capabilities().sharedMemory) {
    const state = fixed({ count: 'i32' })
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

    const game = shared({ history: [0] }, { capacity: 4096 })
    try {
      const record = thread((total: number) => {
        game.history.push(total)
        return game.history
      })
      const updated = await record(state.count)
      if (updated !== game.history) throw new Error('Unexpected shared history')
      history = shared.snapshot(updated)
    } finally {
      await shared.close(game)
    }
  }
  const next = await counter.next()
  document.querySelector('output')!.textContent = JSON.stringify({
    sum,
    sequence,
    progress,
    players,
    history,
    next,
  })
} finally {
  await Promise.all([counter.dispose(), shutdown()])
}
