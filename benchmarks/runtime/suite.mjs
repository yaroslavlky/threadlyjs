import { Scheduler } from '../../packages/scheduler/dist/index.mjs'
import { tasks } from './tasks.mjs'

const megabyte = 1024 * 1024

function summarize(name, workers, durations, elapsedMs) {
  const sorted = durations.toSorted((a, b) => a - b)
  const percentile = (fraction) => sorted[Math.ceil(fraction * sorted.length) - 1]
  return {
    name,
    workers,
    jobs: durations.length,
    elapsedMs,
    jobsPerSecond: (durations.length * 1000) / elapsedMs,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    rawMs: durations,
  }
}

async function measure(name, workers, inputs, run, valid) {
  const start = performance.now()
  const results = await Promise.all(
    inputs.map(async (input) => {
      const sent = performance.now()
      const value = await run(input)
      return { value, duration: performance.now() - sent }
    }),
  )
  const elapsed = performance.now() - start
  if (results.some(({ value }, i) => !valid(value, inputs[i])))
    throw new Error(name + ' returned incorrect data')
  return summarize(
    name,
    workers,
    results.map((result) => result.duration),
    elapsed,
  )
}

// Native workers accept all messages immediately. Threadly admits one active call per worker.
function nativePool(size, spawn) {
  let sequence = 0
  const pending = new Map()
  function receive({ id, error, value }) {
    const request = pending.get(id)
    pending.delete(id)
    if (error) request.reject(new Error(error.message))
    else request.resolve(value)
  }
  function fail(error) {
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }
  const workers = Array.from({ length: size }, () => spawn(receive, fail))
  return {
    run(key, input, transfer = []) {
      const id = sequence++
      const request = Promise.withResolvers()
      pending.set(id, request)
      workers[id % size].postMessage({ id, key, input }, transfer)
      return request.promise
    },
    close: () => Promise.all(workers.map((worker) => worker.terminate())),
  }
}

export async function benchmark({ samples, source, createTransport, spawn }) {
  if (!Number.isSafeInteger(samples) || samples < 1)
    throw new RangeError('Expected a positive sample count')
  const results = []
  const noop = Array(samples).fill(null)
  const cpu = Array.from({ length: samples }, (_, i) => ({ iterations: 60000, seed: i + 1 }))
  const pools = {
    native: (size) => nativePool(size, spawn),
    threadly: (size) => {
      const pool = new Scheduler(createTransport, size, { size, maxQueue: samples })
      return {
        run: (key, input, transfer = []) => pool.run(source, key, input, { transfer }),
        close: () => pool.close(),
      }
    },
  }
  const correct = (value, input) => value === tasks.cpu(input)
  results.push(await measure('same-thread/noop', 0, noop, tasks.noop, (value) => value === 1))
  results.push(await measure('same-thread/cpu', 0, cpu, tasks.cpu, correct))
  for (const [name, create] of Object.entries(pools)) {
    const start = performance.now()
    const cold = create(1)
    try {
      if ((await cold.run('noop', null)) !== 1) throw new Error('Startup check failed')
    } finally {
      const ready = performance.now()
      await cold.close()
      results.push({
        name: name + '/cold',
        firstResultMs: ready - start,
        shutdownMs: performance.now() - ready,
      })
    }
    for (const size of [1, 2, 4]) {
      const pool = create(size)
      try {
        await Promise.all(Array.from({ length: size }, () => pool.run('noop', null)))
        if (size === 1) {
          const durations = []
          for (let i = 0; i < samples; i++) {
            const start = performance.now()
            if ((await pool.run('noop', null)) !== 1) throw new Error('Warm call check failed')
            durations.push(performance.now() - start)
          }
          results.push(
            summarize(
              name + '/round-trip',
              size,
              durations,
              durations.reduce((a, b) => a + b),
            ),
          )
        }
        results.push(
          await measure(
            name + '/noop',
            size,
            noop,
            (input) => pool.run('noop', input),
            (value) => value === 1,
          ),
        )
        results.push(
          await measure(name + '/cpu', size, cpu, (input) => pool.run('cpu', input), correct),
        )
        const buffer = new SharedArrayBuffer(4)
        const increments = 20000
        const counters = Array.from({ length: size }, () => ({ buffer, increments }))
        results.push(
          await measure(
            name + '/atomics',
            size,
            counters,
            (input) => pool.run('counter', input),
            (value) => value === increments,
          ),
        )
        if (Atomics.load(new Int32Array(buffer), 0) !== increments * size)
          throw new Error('Lost increments')
        if (size === 2)
          for (const mode of ['clone', 'transfer']) {
            const inputs = Array.from({ length: Math.min(samples, 40) }, () => ({
              bytes: new Uint8Array(megabyte).fill(0x5a),
            }))
            const run = (input) =>
              pool.run('bulk', input, mode === 'transfer' ? [input.bytes.buffer] : [])
            results.push(
              await measure(
                name + '/bulk/' + mode,
                size,
                inputs,
                run,
                (value, input) =>
                  input.bytes.length === (mode === 'transfer' ? 0 : megabyte) &&
                  value instanceof Uint8Array &&
                  value.length === megabyte &&
                  value.every((byte) => byte === 0xa5),
              ),
            )
          }
      } finally {
        await pool.close()
      }
    }
  }
  for (const size of [0, 1024, megabyte])
    for (const mode of ['clone', 'transfer']) {
      const durations = []
      for (let i = 0; i < samples; i++) {
        const bytes = new Uint8Array(size)
        if (size) bytes[size - 1] = i & 255
        const start = performance.now()
        const result =
          mode === 'transfer'
            ? structuredClone(bytes, { transfer: [bytes.buffer] })
            : structuredClone(bytes)
        durations.push(performance.now() - start)
        if (
          result.length !== size ||
          (size && result[size - 1] !== (i & 255)) ||
          bytes.length !== (mode === 'transfer' ? 0 : size)
        )
          throw new Error('Buffer ownership or integrity check failed')
      }
      results.push(
        summarize(
          mode + '/' + size + 'B',
          0,
          durations,
          durations.reduce((a, b) => a + b),
        ),
      )
    }
  return results
}
