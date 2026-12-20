import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { shared, watch } from '@threadlyjs/core'
import { createTransport } from '@threadlyjs/runtime'
import { Scheduler } from '@threadlyjs/scheduler'

const source = new globalThis.URL('./jobs.mjs', import.meta.url)
const record = shared({ count: 0 })
const references = []
const payloadSize = 1024 * 1024

async function exercisePool() {
  const pool = new Scheduler(
    (url) => {
      const transport = createTransport(url)
      references.push(new WeakRef(transport))
      return transport
    },
    4,
    { size: 2, maxQueue: 8 },
  )
  const listener = () => record.count
  references.push(new WeakRef(listener))
  const unsubscribe = watch(record, listener)
  const controller = new globalThis.AbortController()
  const { signal } = controller
  try {
    for (let batch = 0; batch < 32; batch++) {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => pool.run(source, 'id', null, { signal })),
      )
      assert.equal(new Set(results).size, 2)
      assert.equal(getEventListeners(signal, 'abort').length, 0)
    }

    const jobs = Array.from({ length: 10 }, () => {
      const bytes = new ArrayBuffer(payloadSize)
      return pool.run(source, 'echo', bytes, { signal, transfer: [bytes] })
    })
    controller.abort()
    const results = await Promise.allSettled(jobs)
    assert.ok(
      results.every((result) => result.status === 'rejected' && result.reason === signal.reason),
    )
    assert.equal(getEventListeners(signal, 'abort').length, 0)
  } finally {
    unsubscribe()
    await pool.close()
  }
  return pool
}

const baseline = process.memoryUsage().arrayBuffers
// Keep the closed pools reachable while checking that they released their contents.
const pools = []
for (let cycle = 0; cycle < 8; cycle++) pools.push(await exercisePool())

for (let attempt = 0; attempt < 20; attempt++) {
  await delay(50)
  globalThis.gc()
  if (
    references.every((ref) => !ref.deref()) &&
    process.memoryUsage().arrayBuffers < baseline + payloadSize
  ) {
    break
  }
}
assert.equal(references.filter((ref) => ref.deref()).length, 0)
assert.ok(process.memoryUsage().arrayBuffers < baseline + payloadSize)
for (const pool of pools) assert.equal(pool.stats().workers, 0)
