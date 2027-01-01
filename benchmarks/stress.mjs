import process from 'node:process'
import assert from 'node:assert/strict'
import { createHistogram, performance } from 'node:perf_hooks'
import { entry, pool } from '@threadlyjs/core'
import { tasks } from './runtime/tasks.mjs'

const count = Number(process.env.THREADLY_STRESS_JOBS ?? 1_000_000)
if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('Invalid job count')

const source = new URL('./runtime/stress-worker.mjs', import.meta.url)
const echo = entry(source, 'echo')
const cpu = entry(source, 'cpu')
const crash = entry(source, 'crash')
const pipeline = process.argv.includes('--pipeline')
const workers = pool({ size: 4, maxQueue: 64, pipeline })
const latency = createHistogram()
const workload = { iterations: 100_000 }
const expected = tasks.cpu(workload)
const memory = []
let cancelled = 0
let crashes = 0

function sample(completed) {
  const { rss, heapUsed, arrayBuffers } = process.memoryUsage()
  memory.push({ completed, rss, heapUsed, arrayBuffers })
}

async function submit(index) {
  const slow = index % 32 === 0
  const start = process.hrtime.bigint()
  const value = slow ? await workers.run(cpu, [workload]) : await workers.run(echo, [index])
  latency.record(process.hrtime.bigint() - start)
  assert.equal(value, slow ? expected : index)
}

async function interrupt() {
  const controller = new globalThis.AbortController()
  const options = { signal: controller.signal }
  const burst = Array.from({ length: 64 }, (_, i) => workers.run(echo, [i], options))
  controller.abort()
  for (const result of await Promise.allSettled(burst)) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason, options.signal.reason)
    cancelled++
  }
  // Confirm forward progress before intentionally losing a worker.
  await workers.run(echo, [0])
  const loss = workers.run(crash, [], { timeoutMs: 10000 })
  const survivors = Array.from({ length: 32 }, (_, i) => workers.run(echo, [i]))
  await Promise.all([
    assert.rejects(loss, { code: 'WORKER_FAILED' }),
    ...survivors.map(async (job, i) => assert.equal(await job, i)),
  ])
  crashes++
}

const start = performance.now()
let workloadElapsedMs = 0
try {
  sample(0)
  for (let offset = 0; offset < count; offset += 64) {
    const length = Math.min(64, count - offset)
    const waveStart = performance.now()
    await Promise.all(Array.from({ length }, (_, i) => submit(offset + i)))
    workloadElapsedMs += performance.now() - waveStart
    const done = offset + length
    if (done % 16384 === 0 || done === count) {
      await interrupt()
      sample(done)
    }
  }
} finally {
  await workers.close()
}
const elapsedMs = performance.now() - start
assert.deepEqual(workers.stats(), { active: 0, queued: 0, workers: 0, retiring: 0 })
assert.equal(latency.count, count)
console.log(
  JSON.stringify(
    {
      node: process.version,
      pipeline,
      count,
      cancelled,
      crashes,
      elapsedMs,
      jobsPerSecond: (count * 1000) / elapsedMs,
      workloadElapsedMs,
      workloadJobsPerSecond: (count * 1000) / workloadElapsedMs,
      p50Ms: latency.percentile(50) / 1e6,
      p95Ms: latency.percentile(95) / 1e6,
      p99Ms: latency.percentile(99) / 1e6,
      p99SampleSufficient: count >= 10_000,
      maxRssKiB: process.resourceUsage().maxRSS,
      memory,
    },
    null,
    2,
  ),
)
