import { GraphScope } from '@threadlyjs/memory'
import type { JobLease } from '@threadlyjs/scheduler'
import { visitGraphs } from '../worker/codec.js'

// Only pay for a scope when the encoded payload actually contains a graph.
// Decode results before releasing the worker pins, including returned child nodes.
export function graphJob<T>(values: readonly unknown[], decode: (result: unknown) => T) {
  let scope: GraphScope | undefined
  try {
    visitGraphs(values, (descriptor) => (scope ??= new GraphScope()).reserve(descriptor))
  } catch (error) {
    scope?.release('cancelled')
    throw error
  }
  if (!scope) return
  const active = scope
  let value: T
  const lease: JobLease = {
    async accept(result, signal) {
      value = await active.decode(() => decode(result), signal)
    },
    release: active.release,
  }
  return { lease, value: () => value }
}
