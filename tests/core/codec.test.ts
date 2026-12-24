import { expect, test } from 'vitest'
import { fixed } from '@threadlyjs/memory'
import {
  pack,
  packBatchResults,
  packResult,
  prepareCaptures,
  unpack,
  unpackBatchResults,
  unpackResult,
  visitGraphs,
} from '../../packages/core/src/worker/codec.js'

test('mixed slices in one message restore the same ordinary object', () => {
  const input = { state: fixed({ count: 'i32' }) }
  const encoded = structuredClone(pack([input, input]))

  const a = unpack(encoded.slice(0, 1))
  const b = unpack(encoded.slice(1))

  expect(a[0]).toBe(b[0])
})

test('mixed results use original input descriptors for nested input handles', () => {
  const input = { state: fixed({ count: 'i32' }) }
  const encoded = pack([input])
  const inputs = unpack(structuredClone(encoded))
  const recovered = inputs[0] as typeof input
  const encodedResult = packResult({ state: recovered.state }, inputs)
  const result = unpackResult(structuredClone(encodedResult), encoded) as typeof input

  result.state.count++
  expect(input.state.count).toBe(1)
  const [a, b] = unpack(structuredClone(pack([result.state, input.state])))
  expect(a).toBe(b)
})

test('only encoded graph carriers are visited and prepared captures keep their shared buffer', () => {
  const graph = {
    kind: 'threadly:graph',
    version: 1,
    id: 'test',
    buffer: new SharedArrayBuffer(32),
    slot: 1,
    generation: 1,
    owner: 1,
  } as const
  const table = [{ graph }, { set: [0] }]
  const captures = [{ mixed: [1, table] }, { mixed: [0, table] }] satisfies Parameters<
    typeof prepareCaptures
  >[0]
  const seen: unknown[] = []
  visitGraphs([...pack([{ graph }]), ...captures], (descriptor) => seen.push(descriptor))
  expect(seen).toEqual([graph])

  const invocation = prepareCaptures(captures)
  visitGraphs(invocation, (descriptor) => {
    expect(descriptor.buffer).toBe(graph.buffer)
    descriptor.owner = 2
  })
  expect(graph.owner).toBe(1)

  visitGraphs([{ input: [0, 0] }], (descriptor) => seen.push(descriptor), invocation)
  expect(seen).toEqual([graph, { ...graph, owner: 2 }])
})

test('batch result tables preserve repeated ordinary nodes and resolve inputs across calls', () => {
  const state = fixed({ count: 'i32' })
  const a = pack([state])
  const b = pack([])
  const [wireA, wireB] = structuredClone([a, b])
  const first = unpack(wireA)
  const second = unpack(wireB)
  const result = { state: first[0] as typeof state }

  const reply = structuredClone(
    packBatchResults([
      { result, inputs: first },
      { result, inputs: second },
    ]),
  )
  const [one, two] = unpackBatchResults(reply, [a, b]) as [typeof result, typeof result]
  expect(one).toBe(two)
  one.state.count++
  expect(state.count).toBe(1)

  const direct = unpack(wireA)
  const legacy = packBatchResults([
    { result: first[0], inputs: first },
    { result: direct[0], inputs: direct },
  ])
  expect(legacy).toEqual([[{ input: 0 }], [{ input: 0 }]])
})
