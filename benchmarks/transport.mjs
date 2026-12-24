import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { availableParallelism, cpus, platform, release } from 'node:os'
import process from 'node:process'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { createTransport, parentTransport } from '@threadlyjs/runtime'
import { Connection, serve } from '@threadlyjs/scheduler'

const source = new URL(import.meta.url)
const directions = ['request', 'reply', 'roundtrip']
const templates = new Map()

function template(length) {
  if (!templates.has(length)) templates.set(length, new Uint8Array(length).fill(91))
  return templates.get(length)
}

const handlers = {
  request: (input) => input[0] + input.at(-1),
  reply: (length) => template(length),
  roundtrip: (input) => input,
}

function output(direction, input, transferReply) {
  const value = handlers[direction](input)
  // Echo already owns a copy (or a transferred buffer). Keep reply templates
  // intact regardless of the ownership contract on newly produced results.
  return transferReply && direction === 'reply' ? value.slice() : value
}

if (isMainThread) {
  await benchmark()
} else if (workerData === 'raw') {
  parentPort.on('message', ({ direction, input, transferReply }) => {
    const value = output(direction, input, transferReply)
    const transfer = transferReply && ArrayBuffer.isView(value) ? [value.buffer] : []
    parentPort.postMessage(value, transfer)
  })
} else {
  const moveHandlers = Object.fromEntries(
    directions.map((direction) => [
      direction + ':move',
      (input, _signal, transfer) => {
        const value = output(direction, input, true)
        if (ArrayBuffer.isView(value)) transfer.push(value.buffer)
        return value
      },
    ]),
  )
  serve(parentTransport(), { ...handlers, ...moveHandlers })
}

function rawRoute() {
  const worker = new Worker(source, { workerData: 'raw' })
  let pending
  worker.on('message', (message) => pending.resolve(message))
  worker.on('error', (error) => pending.reject(error))
  return {
    run(direction, input, move) {
      pending = Promise.withResolvers()
      const transfer = move && ArrayBuffer.isView(input) ? [input.buffer] : []
      worker.postMessage({ direction, input, transferReply: move }, transfer)
      return pending.promise
    },
    close: () => worker.terminate(),
  }
}

function rpcRoute(sharedFrames) {
  const port = createTransport(source)
  let requestFrames = 0
  let replyFrames = 0
  const client = new Connection(
    {
      ...port,
      post(message, transfer) {
        if (message.type === 'run' && 'frame' in message) requestFrames++
        port.post(message, transfer)
      },
      listen(onMessage, onFailure) {
        return port.listen((message) => {
          if (message.type === 'result' && 'frame' in message) replyFrames++
          onMessage(message)
        }, onFailure)
      },
    },
    () => {},
    undefined,
    { sharedFrames },
  )
  return {
    run(direction, input, move) {
      const transfer = move && ArrayBuffer.isView(input) ? [input.buffer] : []
      return client.run(direction + (move ? ':move' : ''), input, transfer)
    },
    frames: () => ({ request: requestFrames, reply: replyFrames }),
    close: () => client.close(),
  }
}

function positiveIntegers(values) {
  assert(values.every((value) => Number.isSafeInteger(value) && value > 0))
  return values
}

function percentile(sorted, quantile) {
  return sorted[Math.ceil(sorted.length * quantile) - 1]
}

async function sample(route, mode, direction, size, iterations) {
  const source = template(size)
  const move = mode !== 'clone'
  const before = route.frames?.()
  const durations = []
  const cpu = process.cpuUsage()
  const start = performance.now()
  let reply
  for (let i = 0; i < iterations; i++) {
    // Pre-owned transfer inputs are disposable. Private transfer, unlike that
    // ownership-changing route, includes the copy needed to retain the original.
    const owned = mode === 'owned' && direction !== 'reply' ? source.slice() : undefined
    const sentAt = performance.now()
    const input = direction === 'reply' ? size : (owned ?? (move ? source.slice() : source))
    reply = await route.run(direction, input, move)
    durations.push(performance.now() - sentAt)
    if (direction === 'request') assert.equal(reply, 182)
    else {
      assert.equal(reply.byteLength, size)
      assert.equal(reply[0] + reply.at(-1), 182)
    }
    if (owned) assert.equal(owned.byteLength, 0)
  }
  const elapsedMs = performance.now() - start
  const { user, system } = process.cpuUsage(cpu)
  assert.equal(source.byteLength, size)
  if (direction !== 'request') assert.deepEqual(reply, source)
  const after = route.frames?.()
  const sorted = durations.sort((a, b) => a - b)
  return {
    elapsedMs,
    perSecond: (1000 * iterations) / elapsedMs,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    p99Ms: percentile(sorted, 0.99),
    cpuUs: user + system,
    rssBytesAtEnd: process.memoryUsage.rss(),
    ...(before && {
      frames: { request: after.request - before.request, reply: after.reply - before.reply },
    }),
  }
}

async function benchmark() {
  const [iterations, rounds, warmupRounds] = positiveIntegers(
    [process.argv[2] ?? 200, process.argv[3] ?? 5, process.argv[4] ?? 5].map(Number),
  )
  const sizes = positiveIntegers(
    (process.argv[5] ?? '64,16384,262144,1048576').split(',').map(Number),
  )
  const raw = rawRoute()
  const native = rpcRoute(false)
  const shared = rpcRoute(true)
  const routes = [
    { name: 'raw-clone', route: raw, mode: 'clone' },
    { name: 'raw-owned-transfer', route: raw, mode: 'owned' },
    { name: 'raw-private-transfer', route: raw, mode: 'private' },
    { name: 'rpc-clone', route: native, mode: 'clone' },
    { name: 'rpc-private-transfer', route: native, mode: 'private' },
    { name: 'rpc-shared-frames', route: shared, mode: 'clone' },
  ]
  const measurements = []
  try {
    await Promise.all([
      native.run('request', template(1), false),
      shared.run('request', template(1), false),
    ])
    for (const size of sizes) {
      for (const direction of directions) {
        for (let round = -warmupRounds; round < rounds; round++) {
          const order = round % 2 === 0 ? routes : routes.toReversed()
          for (const { name, route, mode } of order) {
            const result = await sample(route, mode, direction, size, round < 0 ? 20 : iterations)
            if (round < 0) continue
            if (name === 'rpc-shared-frames') {
              const eligible = size >= 16 * 1024 && size <= 1024 * 1024 ? iterations : 0
              assert.deepEqual(result.frames, {
                request: direction === 'reply' ? 0 : eligible,
                reply: direction === 'request' ? 0 : eligible,
              })
            }
            measurements.push({ name, direction, size, round, ...result })
          }
        }
      }
    }
  } finally {
    await Promise.all([raw.close(), native.close(), shared.close()])
  }

  console.log(
    JSON.stringify(
      {
        node: process.version,
        nodeFlags: process.execArgv,
        os: `${platform()} ${release()}`,
        cpu: cpus()[0]?.model,
        parallelism: availableParallelism(),
        baseline: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        dirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).length > 0,
        iterations,
        rounds,
        warmupRounds,
        p99SampleSufficient: iterations >= 10_000,
        measurements,
      },
      null,
      2,
    ),
  )
}
