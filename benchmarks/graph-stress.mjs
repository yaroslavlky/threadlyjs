import assert from 'node:assert/strict'
import process from 'node:process'
import { shared } from '@threadlyjs/core'

const seeds = Number(process.argv[2] ?? 100)
const operations = Number(process.argv[3] ?? 10_000)
if (![seeds, operations].every((n) => Number.isSafeInteger(n) && n > 0))
  throw new RangeError('Expected positive integer counts')

function run(model, action, key, value) {
  switch (action) {
    case 0:
      model.node.count = value
      break
    case 1:
      model.history[key] = value
      break
    case 2:
      model.history.length = key
      break
    case 3:
      model.keys.set(model.node, BigInt(value) << 70n)
      break
    case 4:
      model.flags.add(key)
      break
    case 5:
      model.flags.delete(key)
      break
    case 6:
      model.view[key % 4] = value
      break
    case 7:
      model.label = String(value)
      break
    case 8:
      model.history.push(value)
      break
    case 9:
      model.history.pop()
  }
}

const start = performance.now()
for (let seed = 1; seed <= seeds; seed++) {
  let state = seed
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
  const node = { count: 0 }
  const view = new Uint16Array(4)
  const expected = {
    node,
    alias: node,
    history: [],
    keys: new Map(),
    flags: new Set(),
    view,
    overlap: view.subarray(1),
    label: '',
  }
  expected.self = expected
  const graph = shared(expected, { capacity: 8192 })
  try {
    for (let i = 1; i <= operations; i++) {
      const args = [next() % 10, next() % 64, next()]
      run(expected, ...args)
      run(graph, ...args)
      if (i % 100 === 0 || i === operations) {
        shared.collect(graph)
      }
      const copy = shared.snapshot(graph)
      assert.strictEqual(copy.self, copy)
      assert.strictEqual(copy.node, copy.alias)
      assert.strictEqual(copy.view.buffer, copy.overlap.buffer)
      assert.strictEqual(copy.keys.get(copy.node), expected.keys.get(node))
      assert.deepStrictEqual(copy, expected, 'seed ' + seed + ', operation ' + i)
    }
  } finally {
    await shared.close(graph)
  }
}
console.log(
  JSON.stringify({
    node: process.version,
    seeds,
    operations,
    elapsedMs: performance.now() - start,
  }),
)
