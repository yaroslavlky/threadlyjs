import { execFile } from 'node:child_process'
import { getEventListeners } from 'node:events'
import { promisify } from 'node:util'
import { createTransport } from '@threadlyjs/runtime'
import { Scheduler } from '@threadlyjs/scheduler'
import { expect, test } from 'vitest'

const source = new URL('../fixtures/jobs.mjs', import.meta.url)

test('drain survives a crash, active and queued cancellation, and contended writes', async () => {
  const pool = new Scheduler(createTransport, 4, { size: 2, maxQueue: 512 })
  const state = new Int32Array(new SharedArrayBuffer(8))
  const stop = new AbortController()
  const active = new Int32Array(new SharedArrayBuffer(4))
  const crash = pool.run(source, 'crashAfterWrite', state.buffer)
  const running = pool.run(source, 'cooperative', active.buffer, { signal: stop.signal })
  const failures = Promise.allSettled([crash, running])
  try {
    await expect.poll(() => Atomics.load(state, 0), { timeout: 10_000 }).toBe(1)
    await expect.poll(() => Atomics.load(active, 0), { timeout: 10_000 }).toBe(1)
    const cancelled = pool.run(source, 'increment', state.buffer, { signal: stop.signal })
    const writes = Array.from({ length: 511 }, () => pool.run(source, 'increment', state.buffer))
    const full = pool.stats()
    expect(full).toEqual({ active: 2, queued: 512, workers: 2, retiring: 0 })

    const closing = pool.close()
    stop.abort('superseded')
    Atomics.store(state, 1, 1)
    Atomics.notify(state, 1)
    await expect(cancelled).rejects.toBe('superseded')
    expect(await failures).toMatchObject([
      { status: 'rejected', reason: { code: 'WORKER_FAILED' } },
      { status: 'rejected', reason: 'superseded' },
    ])
    const results = await Promise.all(writes)
    await closing
    expect(new Set(results).size).toBe(511)
    expect(Atomics.load(state, 0)).toBe(512)
    expect(full.queued).toBe(512)
    expect(pool.stats()).toEqual({ active: 0, queued: 0, workers: 0, retiring: 0 })
    expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0)
  } finally {
    await pool.close(0)
  }
}, 15000)

test('repeated pool lifetimes release transferred payloads, connections and subscribers', async () => {
  await promisify(execFile)(process.execPath, ['--expose-gc', 'tests/fixtures/pool-lifetime.mjs'], {
    timeout: 30000,
  })
}, 35000)

test.each([false, true])(
  'mixed workload drains with pipeline=%s',
  async (pipeline) => {
    const args = ['benchmarks/stress.mjs']
    if (pipeline) args.push('--pipeline')
    const { stdout } = await promisify(execFile)(process.execPath, args, {
      env: { ...process.env, THREADLY_STRESS_JOBS: '128' },
      timeout: 15000,
    })
    const report = JSON.parse(stdout)
    expect(report).toMatchObject({
      pipeline,
      count: 128,
      cancelled: 64,
      crashes: 1,
      p99SampleSufficient: false,
    })
    expect(report.elapsedMs).toBeGreaterThan(report.workloadElapsedMs)
    expect(report.jobsPerSecond).toBeCloseTo((report.count * 1000) / report.elapsedMs)
    expect(report.workloadJobsPerSecond).toBeCloseTo(
      (report.count * 1000) / report.workloadElapsedMs,
    )
    expect(report.p50Ms).toBeGreaterThan(0)
    expect(report.p95Ms).toBeGreaterThanOrEqual(report.p50Ms)
    expect(report.p99Ms).toBeGreaterThanOrEqual(report.p95Ms)
  },
  20000,
)
