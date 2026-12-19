import { capabilities, createTransport } from '@threadlyjs/runtime'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function receive(transport, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe()
      reject(new Error('Timed out waiting for worker message'))
    }, timeout)
    const unsubscribe = transport.listen(
      (message) => {
        clearTimeout(timer)
        unsubscribe()
        resolve(message)
      },
      (error) => {
        clearTimeout(timer)
        unsubscribe()
        reject(error)
      },
    )
  })
}

const current = capabilities()
assert(current.moduleWorkers, 'module workers must be available')
assert(current.transferables, 'transferables must be available')
assert(
  Number.isInteger(current.parallelism) && current.parallelism > 0,
  'parallelism must be positive',
)
assert(!current.blocking, 'blocking must be disabled on the main event loop')

const transport = createTransport(new URL('./echo-worker.mjs', import.meta.url))
try {
  const graph = { nested: ['ok', 42], bytes: Uint8Array.of(3, 5, 8) }
  const workerCapabilities = receive(transport)
  transport.post({ probeCapabilities: true })
  const workerProbe = await workerCapabilities
  assert(workerProbe.capabilities.blocking, 'blocking should be available in the worker context')

  const echoed = receive(transport)
  transport.post(graph)
  const clone = await echoed
  assert(clone.echoed.nested[1] === 42, 'cloneable graph did not round-trip')
  assert(clone.echoed.bytes[2] === 8, 'typed-array bytes did not round-trip')

  const buffer = new ArrayBuffer(4)
  new Uint8Array(buffer).set([1, 2, 4, 8])
  const transferred = receive(transport)
  transport.post(buffer, [buffer])
  assert(buffer.byteLength === 0, 'transfer did not detach the sender buffer')
  const received = await transferred
  assert(received.echoed.byteLength === 4, 'transferred buffer did not reach worker')
  assert([...new Uint8Array(received.echoed)].join(',') === '1,2,4,8', 'transferred bytes changed')

  let observed = 0
  const unsubscribe = transport.listen(
    () => observed++,
    () => {},
  )
  unsubscribe()
  const confirmation = receive(transport)
  transport.post({ afterUnsubscribe: true })
  await confirmation
  assert(observed === 0, 'unsubscribed listener received a message')
} finally {
  await transport.terminate()
  await transport.terminate()
}

const broken = createTransport(new URL('./failure-worker.mjs', import.meta.url))
try {
  const error = await receive(broken).catch((reason) => reason)
  assert(error instanceof Error, 'worker failure was not normalized to Error')
  assert(error.message.includes('runtime fixture failure'), `unexpected failure: ${error.message}`)
} finally {
  await broken.terminate()
}

let runtime = 'node'
if (typeof Bun !== 'undefined') {
  runtime = 'bun'
} else if (typeof Deno !== 'undefined') {
  runtime = 'deno'
}

console.log(JSON.stringify({ runtime, capabilities: current }))
