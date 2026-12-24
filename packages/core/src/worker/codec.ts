import {
  describeFixed,
  describeGraph,
  describeJson,
  describeMutex,
  restoreFixed,
  restoreGraph,
  restoreJson,
  restoreMutex,
  type FixedDescriptor,
  type GraphDescriptor,
  type JsonDescriptor,
  type MutexDescriptor,
} from '@threadlyjs/memory'
import { capabilities } from '@threadlyjs/runtime'

import {
  decodeTable,
  encode,
  envelope,
  mixedValue,
  validIndex,
  type Container,
  type Copy,
  type Mixed,
} from './mixed.js'

type Handle =
  | { mutex: MutexDescriptor }
  | { fixed: FixedDescriptor }
  | { json: JsonDescriptor }
  | { graph: GraphDescriptor }
type Value = Copy | Handle | Mixed<Handle>

// An exact input handle keeps its caller-side carrier. The tuple selects a
// handle node within a mixed input rather than restoring the whole input.
type InputRef = number | [root: number, node: number]
type Input = { input: InputRef }
type Result = Value | Input | Mixed<Handle | Input>

function describeHandle(value: unknown): Handle | undefined {
  const fixed = describeFixed(value)
  if (fixed) return { fixed }
  const json = describeJson(value)
  if (json) return { json }
  const mutex = describeMutex(value)
  if (mutex) return { mutex }
  const graph = describeGraph(value)
  // The memory package retains a captured facade for this exact descriptor.
  if (graph) return { graph }
}

function isHandle<T extends Handle | Input>(node: T | Copy | Container): node is T {
  return (
    Object.hasOwn(node, 'fixed') ||
    Object.hasOwn(node, 'json') ||
    Object.hasOwn(node, 'mutex') ||
    Object.hasOwn(node, 'graph') ||
    Object.hasOwn(node, 'input')
  )
}

export function pack(values: readonly unknown[]): Value[] {
  return encode(values, describeHandle, isHandle, false)
}

function graphDescriptor(data: unknown): GraphDescriptor {
  if (!data || typeof data !== 'object') throw new TypeError('Invalid graph descriptor')
  const field = (name: keyof GraphDescriptor): unknown =>
    Object.getOwnPropertyDescriptor(data, name)?.value
  if (
    field('kind') !== 'threadly:graph' ||
    field('version') !== 1 ||
    typeof field('id') !== 'string' ||
    typeof SharedArrayBuffer === 'undefined' ||
    !(field('buffer') instanceof SharedArrayBuffer) ||
    !validIndex(field('slot'), Number.MAX_SAFE_INTEGER) ||
    !validIndex(field('generation'), Number.MAX_SAFE_INTEGER) ||
    !validIndex(field('owner'), Number.MAX_SAFE_INTEGER)
  ) {
    throw new TypeError('Invalid graph descriptor')
  }
  return data as GraphDescriptor
}

function createDecoder() {
  let handles: Map<unknown, { tag: string; handle: object }> | undefined
  let buffers: Map<SharedArrayBuffer, object> | undefined

  return (tag: string, data: unknown): object => {
    if (tag === 'graph') return restoreGraph(graphDescriptor(data))
    if (tag !== 'json' && tag !== 'fixed' && tag !== 'mutex') {
      throw new TypeError('Unknown task argument encoding')
    }

    handles ??= new Map()
    buffers ??= new Map()
    const cached = handles.get(data)
    if (cached?.tag === tag) return cached.handle

    let wrapper: object
    if (tag === 'json') {
      wrapper = restoreJson(data as JsonDescriptor, capabilities())
    } else if (tag === 'fixed') {
      wrapper = restoreFixed(data as FixedDescriptor)
    } else {
      wrapper = restoreMutex(data as MutexDescriptor)
    }

    const descriptor = describeJson(wrapper) ?? describeFixed(wrapper) ?? describeMutex(wrapper)
    if (!descriptor) throw new TypeError('Invalid shared handle')

    const handle = buffers.get(descriptor.buffer) ?? wrapper
    buffers.set(descriptor.buffer, handle)
    handles.set(data, { tag, handle })
    return handle
  }
}

type Decoder = ReturnType<typeof createDecoder>
type DecodedTable = { nodes: unknown[]; sources: Map<object, number>; decode: Decoder }
type InputSources = { direct: Map<object, number>; tables: Map<DecodedTable, number> }

// Tables can be split among calls in one batch, but never reused across cloned messages.
const decodedTables = new WeakMap<unknown[], DecodedTable>()
const inputHandles = new WeakMap<readonly unknown[], InputSources>()

export function unpack(values: unknown): unknown[] {
  if (!Array.isArray(values)) throw new TypeError('Expected encoded task arguments')

  const roots = []
  const copies = []
  for (const value of values) {
    const node = envelope(value)
    roots.push(node)
    if (node[0] === 'copy') copies.push(node[1])
  }
  if (copies.length === roots.length) return copies
  let decode: Decoder | undefined
  for (const [tag, data] of roots) {
    if (tag !== 'mixed') continue
    const [, table] = mixedValue(data)
    decode = decodedTables.get(table)?.decode
    if (decode) break
  }
  decode ??= createDecoder()
  const direct = new Map<object, number>()
  const tables = new Map<DecodedTable, number>()

  const unpacked = roots.map(([tag, data], root) => {
    if (tag === 'copy') return data
    if (tag !== 'mixed') {
      const handle = decode(tag, data)
      direct.set(handle, root)
      return handle
    }

    const [index, table] = mixedValue(data)
    let decoded = decodedTables.get(table)
    if (!decoded) {
      const sources = new Map<object, number>()
      const nodes = decodeTable(table, (tag, data, node) => {
        if (tag === 'copy') return data
        const handle = decode(tag, data)
        sources.set(handle, node)
        return handle
      })
      decoded = { nodes, sources, decode }
      decodedTables.set(table, decoded)
    }
    if (!tables.has(decoded)) tables.set(decoded, root)
    return decoded.nodes[index]
  })
  inputHandles.set(unpacked, { direct, tables })
  return unpacked
}

function describeResult(value: object, inputs: readonly unknown[]): Handle | Input | undefined {
  const sources = inputHandles.get(inputs)
  if (sources) {
    const direct = sources.direct.get(value)
    if (direct !== undefined) return { input: direct }
    for (const [table, root] of sources.tables) {
      const node = table.sources.get(value)
      if (node !== undefined) return { input: [root, node] }
    }
  }

  const handle = describeHandle(value)
  if (!handle || sources) return handle
  // Retain the direct form for callers passing an ordinary array of inputs.
  const index = inputs.indexOf(value)
  return index === -1 ? handle : { input: index }
}

export function packResult(result: unknown, inputs: readonly unknown[]): [Result] {
  if (result === null || typeof result !== 'object') return [{ copy: result }]
  const [encoded] = encode(
    [result],
    (value) => describeResult(value, inputs),
    isHandle<Handle | Input>,
    false,
  )
  return [encoded!]
}

/** Pack all batch results at publication, sharing one table for mixed nodes. */
export function packBatchResults(
  calls: readonly { result: unknown; inputs: readonly unknown[] }[],
): [Result][] {
  const refs = new Map<object, InputRef>()
  const seen = new Set<DecodedTable>()
  let offset = 0
  for (const { inputs } of calls) {
    const sources = inputHandles.get(inputs)
    const start = offset
    offset += inputs.length
    if (!sources) continue
    for (const [handle, root] of sources.direct) {
      if (!refs.has(handle)) refs.set(handle, start + root)
    }
    for (const [table, root] of sources.tables) {
      if (seen.has(table)) continue
      seen.add(table)
      for (const [handle, node] of table.sources) {
        if (!refs.has(handle)) refs.set(handle, [start + root, node])
      }
    }
  }

  const results = encode(
    calls.map(({ result }) => result),
    (value) => {
      const input = refs.get(value)
      return input === undefined ? describeHandle(value) : { input }
    },
    isHandle<Handle | Input>,
    false,
  )

  return results.map((value, i) => {
    if (!('input' in value)) return [value]
    // Preserve the per-call reference format for direct (v1-compatible) replies.
    const { result, inputs } = calls[i]!
    return [describeResult(result as object, inputs)!]
  })
}

function invalidInputRef(): never {
  throw new TypeError('Invalid task result input reference')
}

function inputDescriptor(ref: unknown, inputs: readonly unknown[]): [string, unknown] {
  let wire: unknown
  if (validIndex(ref, inputs.length)) {
    wire = inputs[ref]
  } else {
    if (!Array.isArray(ref) || ref.length !== 2 || !validIndex(ref[0], inputs.length)) {
      return invalidInputRef()
    }
    const [tag, data] = envelope(inputs[ref[0]])
    if (tag !== 'mixed') return invalidInputRef()

    const [, nodes] = mixedValue(data)
    if (!validIndex(ref[1], nodes.length)) return invalidInputRef()
    wire = nodes[ref[1]]
  }

  const [tag, data] = envelope(wire)
  if (tag !== 'mutex' && tag !== 'fixed' && tag !== 'json' && tag !== 'graph') {
    return invalidInputRef()
  }
  return [tag, data]
}

function decodeResultLeaf(inputs: readonly Value[]) {
  const decode = createDecoder()
  return (tag: string, data: unknown): unknown => {
    if (tag === 'copy') return data
    if (tag === 'input') return decode(...inputDescriptor(data, inputs))
    return decode(tag, data)
  }
}

function resultEnvelope(result: unknown): [string, unknown] {
  if (!Array.isArray(result) || result.length !== 1) throw new TypeError('Expected one task result')
  return envelope(result[0])
}

export function unpackResult(result: unknown, inputs: readonly Value[]): unknown {
  const [tag, data] = resultEnvelope(result)
  if (tag === 'copy') return data
  const leaf = decodeResultLeaf(inputs)
  if (tag !== 'mixed') return leaf(tag, data)
  const [root, table] = mixedValue(data)
  return decodeTable(table, leaf)[root]
}

/** Restore mixed result aliases across calls without sharing state with other batches. */
export function unpackBatchResults(
  results: unknown,
  inputs: readonly (readonly Value[])[],
): unknown[] {
  if (!Array.isArray(results) || results.length !== inputs.length) {
    throw new TypeError('Invalid batch response')
  }

  const tables = new Map<unknown[], unknown[]>()
  let leaf: ReturnType<typeof decodeResultLeaf> | undefined
  return Array.from(results, (result: unknown, i) => {
    const [tag, data] = resultEnvelope(result)
    if (tag !== 'mixed') return decodeResultLeaf(inputs[i]!)(tag, data)

    const [root, table] = mixedValue(data)
    let nodes = tables.get(table)
    if (!nodes) {
      leaf ??= decodeResultLeaf(inputs.flat())
      nodes = decodeTable(table, leaf)
      tables.set(table, nodes)
    }
    return nodes[root]
  })
}

export function snapshotCaptures(values: unknown[]): Value[] {
  return encode(values, describeHandle, isHandle, true)
}

/** Give one invocation fresh graph descriptors without cloning native captures. */
export function prepareCaptures(captures: readonly Value[]): Value[] {
  type Table = Mixed<Handle>['mixed'][1]
  const tables = new Map<Table, Table>()
  const descriptors = new Map<GraphDescriptor, GraphDescriptor>()

  function fresh<T extends Value | Container>(value: T): T {
    if (!('graph' in value)) return value
    let graph = descriptors.get(value.graph)
    if (!graph) {
      graph = { ...value.graph }
      descriptors.set(value.graph, graph)
    }
    return { ...value, graph }
  }

  return captures.map((value) => {
    if (!('mixed' in value)) return fresh(value)
    const [root, table] = value.mixed
    let copy = tables.get(table)
    if (!copy) {
      copy = table.map(fresh)
      tables.set(table, copy)
    }
    return { mixed: [root, copy] }
  })
}

/** Visit graph carriers in encoded inputs or results, not in application data. */
export function visitGraphs(
  values: readonly unknown[],
  visit: (descriptor: GraphDescriptor) => void,
  inputs?: readonly unknown[],
): void {
  const tables = new Set<unknown[]>()
  const seen = new Set<GraphDescriptor>()

  function leaf(tag: string, data: unknown) {
    if (tag === 'input' && inputs) [tag, data] = inputDescriptor(data, inputs)
    if (tag !== 'graph') return
    const graph = graphDescriptor(data)
    if (seen.has(graph)) return
    seen.add(graph)
    visit(graph)
  }

  for (const value of values) {
    const [tag, data] = envelope(value)
    if (tag !== 'mixed') {
      leaf(tag, data)
      continue
    }
    const [, table] = mixedValue(data)
    if (tables.has(table)) continue
    tables.add(table)
    for (const node of table) leaf(...envelope(node))
  }
}

export function decodeCall(input: unknown) {
  if (!input || typeof input !== 'object') throw new TypeError('Invalid task payload')

  const encoded: unknown = Object.getOwnPropertyDescriptor(input, 'values')?.value
  const captureCount: unknown = Object.getOwnPropertyDescriptor(input, 'count')?.value
  if (
    !Array.isArray(encoded) ||
    typeof captureCount !== 'number' ||
    !Number.isSafeInteger(captureCount) ||
    captureCount < 0 ||
    captureCount > encoded.length
  ) {
    throw new TypeError('Invalid task payload')
  }

  // Decode before splitting so references to the same handle stay aliased.
  const values = unpack(encoded)
  if (!captureCount) return { values, captures: [], args: values }
  return { values, captures: values.slice(0, captureCount), args: values.slice(captureCount) }
}

export const graphCodec = 'threadly:graph/1'

export function requiredCodec(values: readonly Value[]) {
  return values.some((value) => 'mixed' in value || 'graph' in value) ? graphCodec : undefined
}
