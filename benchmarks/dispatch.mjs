import assert from 'node:assert/strict'
import { availableParallelism, cpus } from 'node:os'
import process from 'node:process'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { entry, pool, register, transferResult } from '@threadlyjs/core'
import { tasks } from './runtime/tasks.mjs'

const source = new URL(import.meta.url)
const size = 2
const jobs = 40
const add = entry(source, 'add')
const bulk = entry(source, 'bulk')
const move = entry(source, 'move')

if (isMainThread) {
  await benchmark()
} else if (workerData === 'native') {
  parentPort.on('message', (input) => parentPort.postMessage(tasks.bulk(input)))
} else {
  register({
    add: (n) => n + 1,
    bulk: tasks.bulk,
    move(input) {
      const result = tasks.bulk(input)
      transferResult(result.buffer)
      return result
    },
  })
}

// Keep one outstanding call per lane in both bounded cases.
async function bounded(inputs, run) {
  const values = []
  let next = 0
  async function lane(index) {
    while (next < inputs.length) {
      const i = next++
      values[i] = await run(inputs[i], index)
    }
  }
  await Promise.all(Array.from({ length: size }, (_, i) => lane(i)))
  return values
}

function nativeLane() {
  const worker = new Worker(source, { workerData: 'native' })
  let pending
  worker.on('message', (value) => pending.resolve(value))
  worker.on('error', (error) => pending.reject(error))
  return {
    run(input) {
      pending = Promise.withResolvers()
      worker.postMessage(input)
      return pending.promise
    },
    close: () => worker.terminate(),
  }
}

async function benchmark() {
  const lanes = Array.from({ length: size }, nativeLane)
  const options = { size, maxQueue: 1024, idleMs: 300_000 }
  const workers = pool(options)
  const pipeline = pool({ ...options, pipeline: true })
  const inputs = Array.from({ length: jobs }, (_, i) => ({
    bytes: new Uint8Array(1024 ** 2).fill(i),
  }))
  const tuples = Array.from({ length: 1024 }, (_, i) => [i])
  const cases = {
    nativeBounded: () => bounded(inputs, (input, i) => lanes[i].run(input)),
    threadlyBounded: () => bounded(inputs, (input) => workers.run(bulk, [input])),
    queued: () => Promise.all(inputs.map((input) => workers.run(bulk, [input]))),
    pipelined: () => Promise.all(inputs.map((input) => pipeline.run(bulk, [input]))),
    moveReply: () => Promise.all(inputs.map((input) => workers.run(move, [input]))),
    singleCalls: () => Promise.all(tuples.map((args) => workers.run(add, args))),
    batches: async () => {
      const batches = Array.from({ length: 16 }, (_, i) =>
        workers.batch(add, tuples.slice(i * 64, (i + 1) * 64)),
      )
      return (await Promise.all(batches)).flat()
    },
  }
  const rawMs = {}
  const names = Object.keys(cases)
  try {
    for (let round = -1; round < names.length; round++) {
      for (const name of names) {
        const start = performance.now()
        const results = await cases[name]()
        const elapsed = performance.now() - start
        if (name === 'singleCalls' || name === 'batches') {
          assert.deepEqual(
            results,
            tuples.map(([i]) => i + 1),
          )
        } else {
          assert.equal(results.length, jobs)
          results.forEach((value, i) => {
            assert.equal(value.byteLength, 1024 ** 2)
            assert.equal(inputs[i].bytes.byteLength, 1024 ** 2)
            assert.deepEqual(value, new Uint8Array(1024 ** 2).fill(i ^ 0xff))
          })
        }
        if (round >= 0) (rawMs[name] ??= []).push(elapsed)
      }
      names.push(names.shift())
    }
    const medianMs = Object.fromEntries(
      Object.entries(rawMs).map(([name, values]) => [
        name,
        values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)],
      ]),
    )
    console.log(
      JSON.stringify(
        {
          node: process.version,
          cpu: cpus()[0]?.model,
          parallelism: availableParallelism(),
          size,
          medianMs,
          rawMs,
        },
        null,
        2,
      ),
    )
  } finally {
    await Promise.all([...lanes.map((lane) => lane.close()), workers.close(), pipeline.close()])
  }
}
