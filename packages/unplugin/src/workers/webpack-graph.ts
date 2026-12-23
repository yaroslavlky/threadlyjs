import { hostMatcher } from './identity.js'
import { clean, urlQuery } from './requests.js'

export const webpackWorkerQuery = '?threadly-worker'

type Dependency = { category: string }
type Block<D> = { dependencies: readonly D[] }
type Module<B = unknown> = {
  blocks: readonly B[]
  identifier(): string
  resource?: unknown
  resourceResolveData?: { path?: string } | undefined
  modules?: unknown
}

function resource(module: Module) {
  return typeof module.resource === 'string' ? module.resource : undefined
}

function variant(module: Module, query: string) {
  const filename = sourceFile(module)
  return filename && resource(module) === filename + query ? filename : undefined
}

function sourceFile(module: Module) {
  const id = resource(module)
  return id === undefined ? undefined : (module.resourceResolveData?.path ?? clean(id))
}

function displayModule(module: Module) {
  return resource(module) ?? module.identifier()
}

type Graph<M, D> = {
  getModule(dependency: D): M | null | undefined
  getOutgoingConnections(module: M): Iterable<{
    module: M | null | undefined
    dependency: Dependency | null
  }>
}

type Worker<B> = {
  host: string
  isHost: ReturnType<typeof hostMatcher>
  wrapperId: string
  workerId: string
  block: B
}

function importViolation<M extends Module, D>(
  root: M,
  isHost: ReturnType<typeof hostMatcher>,
  graph: Graph<M, D>,
) {
  const rootId = root.identifier()
  const parents = new Map<string, M | undefined>([[rootId, undefined]])
  const pending = [root]

  function trace(module: M) {
    const path = [displayModule(module)]
    for (
      let parent = parents.get(module.identifier());
      parent;
      parent = parents.get(parent.identifier())
    ) {
      path.push(displayModule(parent))
    }
    return `Threadly worker import path: ${path.reverse().join(' → ')}.`
  }

  for (const module of pending) {
    if (module.identifier() !== rootId && isHost(sourceFile(module))) {
      return `${trace(module)} Cannot import the host module from its extracted worker.`
    }

    for (const { module: target, dependency } of graph.getOutgoingConnections(module)) {
      // Native nested worker entrypoints are not children in the worker chunk group.
      if (dependency?.category === 'worker') {
        return `${trace(module)} Nested workers are not supported.`
      }
      if (!target || parents.has(target.identifier())) continue
      parents.set(target.identifier(), module)
      pending.push(target)
    }
  }
}

function inspectWorkerImports<D extends Dependency, B extends Block<D>, M extends Module<B>>(
  modules: Iterable<M>,
  graph: Graph<M, D>,
): { workers: Worker<B>[]; error?: string } {
  const workers: Worker<B>[] = []
  for (const wrapper of modules) {
    const host = variant(wrapper, urlQuery)
    if (!host) continue

    // Both bundlers represent the generated constructor as a worker dependency
    // inside an async block, which later identifies the worker's own chunk group.
    const block = wrapper.blocks.find((block) =>
      block.dependencies.some((dependency) => dependency.category === 'worker'),
    )
    const dependency = block?.dependencies.find((dependency) => dependency.category === 'worker')
    const root = dependency && graph.getModule(dependency)
    if (!block || !root || variant(root, webpackWorkerQuery) !== host) {
      return { workers, error: `Threadly could not resolve the native worker entry for ${host}.` }
    }

    const isHost = hostMatcher(host)
    const error = importViolation(root, isHost, graph)
    if (error) return { workers, error }
    workers.push({
      host,
      isHost,
      wrapperId: wrapper.identifier(),
      workerId: root.identifier(),
      block,
    })
  }

  return { workers }
}

type Chunk = {
  id?: string | number | null | undefined
  name?: string | null | undefined
  files: Iterable<string>
}
type Group<C> = {
  chunks: readonly C[]
  childrenIterable: Iterable<Group<C>>
  getEntrypointChunk?(): C | null | undefined
}
type ChunkGraph<B, C, M> = {
  getBlockChunkGroup(block: B): Group<C> | null | undefined
  getChunkModulesIterable(chunk: C): Iterable<M>
}

function chunkName(chunk: Chunk) {
  return [...chunk.files].join(', ') || chunk.name || String(chunk.id)
}

function* chunkModules(modules: Iterable<Module>): Generator<Module> {
  for (const module of modules) {
    yield module
    // Scope hoisting replaces normal modules with a concatenation in both bundlers.
    if (Array.isArray(module.modules)) yield* chunkModules(module.modules as Module[])
  }
}

function* groupChunks<C>(root: Group<C>) {
  const groups = new Set([root])
  const visited = new Set<C>()
  for (const group of groups) {
    for (const child of group.childrenIterable) groups.add(child)
    for (const chunk of group.chunks) {
      if (visited.has(chunk)) continue
      visited.add(chunk)
      yield chunk
    }
  }
}

function inspectWorkerChunks<B, C extends Chunk, M extends Module>(
  workers: readonly Worker<B>[],
  chunks: Iterable<C>,
  graph: ChunkGraph<B, C, M>,
) {
  for (const worker of workers) {
    const group = graph.getBlockChunkGroup(worker.block)
    const entry = group?.getEntrypointChunk?.()
    if (!group || !entry) {
      // A tree-shaken constructor has no output group and no emitted wrapper.
      const wrapperEmitted = [...chunks].some((chunk) =>
        [...chunkModules(graph.getChunkModulesIterable(chunk))].some(
          (module) => module.identifier() === worker.wrapperId,
        ),
      )
      if (wrapperEmitted) return `Threadly could not inspect the worker chunks for ${worker.host}.`
      continue
    }

    let foundEntry = false
    for (const chunk of groupChunks(group)) {
      for (const module of chunkModules(graph.getChunkModulesIterable(chunk))) {
        const id = module.identifier()
        if (id === worker.workerId) {
          foundEntry = true
          continue
        }
        if (worker.isHost(sourceFile(module)) && id !== worker.wrapperId) {
          return `Threadly worker chunk path: ${chunkName(entry)} → ${chunkName(chunk)} contains ${displayModule(module)}. Keep worker dependencies separate from host initialization.`
        }
      }
    }

    if (!foundEntry) {
      return `Threadly could not inspect the emitted worker entry for ${worker.host}.`
    }
  }
}

type Compilation<D, B, M, C> = {
  moduleGraph: Graph<M, D>
  chunkGraph: ChunkGraph<B, C, M>
  chunks: Iterable<C>
  errors: { push(error: Error): unknown }
  hooks: {
    finishModules: { tap(name: string, callback: (modules: Iterable<M>) => void): void }
    afterSeal: { tap(name: string, callback: () => void): void }
  }
}

export function installWorkerChecks<
  D extends Dependency,
  B extends Block<D>,
  M extends Module<B>,
  C extends Chunk,
>(name: string, compilation: Compilation<D, B, M, C>, rejectOutput: () => void) {
  let workers: readonly Worker<B>[] = []
  function reject(error: string) {
    rejectOutput()
    compilation.errors.push(new Error(error))
  }

  compilation.hooks.finishModules.tap(name, (modules) => {
    const result = inspectWorkerImports<D, B, M>(modules, compilation.moduleGraph)
    if (result.error) {
      reject(result.error)
    } else {
      workers = result.workers
    }
  })

  compilation.hooks.afterSeal.tap(name, () => {
    const error = inspectWorkerChunks(workers, compilation.chunks, compilation.chunkGraph)
    if (error) reject(error)
  })
}
