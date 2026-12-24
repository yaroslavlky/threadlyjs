import { expect, test } from 'vitest'
import { fixed } from '@threadlyjs/memory'
import { pack, snapshotCaptures, unpack } from '../../packages/core/src/worker/codec.js'

test('native arguments retain ordinary data and capture snapshots preserve cycles and aliases', () => {
  const values = Array.from({ length: 100_000 }, (_, index) => index)
  const map = new Map<unknown, unknown>()
  map.set(map, new Set([values]))
  const [encoded] = pack([values])
  expect(encoded && 'copy' in encoded && encoded.copy).toBe(values)

  const captures = snapshotCaptures([map, values])
  values[0] = -1
  const [copy, alias] = unpack(captures) as [typeof map, number[]]
  expect((copy.get(copy) as Set<unknown>).has(alias)).toBe(true)
  expect(alias[0]).toBe(0)
})

test('an earlier direct handle is also recognized deep inside ordinary containers', () => {
  const state = fixed({ count: 'i32' })
  const map = new Map([[state, new Set([state])]])
  const [handle, copy] = unpack(structuredClone(pack([state, { map }]))) as [
    typeof state,
    { map: typeof map },
  ]
  expect(copy.map.get(handle)?.has(handle)).toBe(true)
})

test('native validation inspects hidden error fields without invoking accessors', () => {
  let reads = 0
  const error = new Error()
  Object.defineProperty(error, 'errors', {
    get() {
      reads++
      return []
    },
  })
  expect(() => pack([new Set([new Map([[error, 1]])])])).toThrow('data properties')
  expect(reads).toBe(0)
})
