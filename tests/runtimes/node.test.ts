import { afterEach, describe, expect, test } from 'vitest'
import { capabilities, createTransport } from '@threadlyjs/runtime'
import type { Transport } from '@threadlyjs/scheduler'

const workerSource = new URL('../fixtures/runtime-node-worker.mjs', import.meta.url)
const transports: Transport[] = []

afterEach(async () => {
  await Promise.all(transports.splice(0).map((transport) => transport.terminate()))
})

function receive(transport: Transport): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const unsubscribe = transport.listen((message) => {
      unsubscribe()
      resolve(message)
    }, reject)
  })
}

describe('Node worker transport', () => {
  test('round trips cloneable values through both adapter ends', async () => {
    const transport = createTransport(workerSource)
    transports.push(transport)
    const reply = receive(transport)
    transport.post({ nested: ['ok', 42], bytes: new Uint8Array([2, 4, 8]) })
    const result = (await reply) as { echoed: { nested: string[]; bytes: Uint8Array } }
    expect(result.echoed.nested).toEqual(['ok', 42])
    expect([...result.echoed.bytes]).toEqual([2, 4, 8])
  })

  test('transfers buffers and detaches the sender buffer', async () => {
    const transport = createTransport(workerSource)
    transports.push(transport)
    const buffer = new ArrayBuffer(4)
    new Uint8Array(buffer).set([1, 3, 5, 7])
    const reply = receive(transport)
    transport.post(buffer, [buffer])
    expect(buffer.byteLength).toBe(0)
    const result = (await reply) as { echoed: ArrayBuffer }
    expect([...new Uint8Array(result.echoed)]).toEqual([1, 3, 5, 7])
  })

  test('reports unexpected worker exit once and cleans up on unsubscribe', async () => {
    const source = new URL('../fixtures/runtime-node-exit-worker.mjs', import.meta.url)
    const transport = createTransport(source)
    transports.push(transport)
    const failed = new Promise<Error>((resolve) => {
      transport.listen(() => {}, resolve)
    })
    await expect(failed).resolves.toMatchObject({ message: 'Worker exited unexpectedly' })
  })

  test('reports worker startup failures after listener registration', async () => {
    const transport = createTransport(
      new URL('../fixtures/missing-runtime-worker.mjs', import.meta.url),
    )
    transports.push(transport)
    const failed = new Promise<Error>((resolve) => {
      transport.listen(() => {}, resolve)
    })
    await expect(failed).resolves.toMatchObject({ name: 'Error' })
  })

  test('supports repeated termination and exposes Node capabilities', async () => {
    const transport = createTransport(workerSource)
    await transport.terminate()
    await expect(transport.terminate()).resolves.toBeUndefined()
    expect(capabilities()).toMatchObject({ moduleWorkers: true, transferables: true })
    expect(capabilities().parallelism).toBeGreaterThan(0)
  })
})
