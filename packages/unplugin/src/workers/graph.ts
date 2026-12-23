import type { ModuleInfo, OutputChunk } from 'rollup'
import { hostMatcher } from './identity.js'
import { urlQuery } from './requests.js'

type ModuleGraph = {
  getModuleIds(): Iterable<string>
  getModuleInfo(
    id: string,
  ): Pick<ModuleInfo, 'meta' | 'isEntry' | 'importedIds' | 'dynamicallyImportedIds'> | null
}

type Output = Record<
  string,
  | { type: 'asset' }
  | Pick<OutputChunk, 'type' | 'facadeModuleId' | 'moduleIds' | 'imports' | 'dynamicImports'>
>

export function checkImports(
  root: string,
  isHost: (id: string) => boolean,
  imports: (id: string) => Iterable<string>,
) {
  const parents = new Map<string, string | undefined>([[root, undefined]])
  for (const id of parents.keys()) {
    for (const dependency of imports(id)) {
      if (isHost(dependency)) {
        const path = [dependency]
        for (
          let parent: string | undefined = id;
          parent !== undefined;
          parent = parents.get(parent)
        ) {
          path.push(parent)
        }
        throw new Error(
          `Cannot import the host module from its extracted worker (${path.reverse().join(' -> ')}).`,
        )
      }
      if (!parents.has(dependency)) parents.set(dependency, id)
    }
  }
}

function* workerEntries(graph: ModuleGraph) {
  for (const id of graph.getModuleIds()) {
    const info = graph.getModuleInfo(id)
    if (!info?.isEntry) continue
    const host = info.meta.threadlyHost
    if (typeof host === 'string') yield { id, host }
  }
}

export function workerGraph(matchHost = hostMatcher) {
  return {
    buildEnd(this: ModuleGraph, error?: Error | null) {
      if (error) return
      for (const { id, host } of workerEntries(this)) {
        checkImports(id, matchHost(host), (moduleId) => {
          const info = this.getModuleInfo(moduleId)
          if (moduleId.endsWith(urlQuery) || info?.meta.threadlyNested) {
            throw new Error(`Nested Threadly worker in ${id}: ${moduleId}`)
          }
          if (!info) throw new Error(`Missing worker module information for ${moduleId}`)
          return [...info.importedIds, ...info.dynamicallyImportedIds]
        })
      }
    },
    generateBundle: {
      order: 'post' as const,
      handler(this: ModuleGraph, _options: unknown, output: Output) {
        for (const { id: worker, host } of workerEntries(this)) {
          const isHost = matchHost(host)
          const root = Object.keys(output).find((file) => {
            const chunk = output[file]
            return chunk?.type === 'chunk' && chunk.facadeModuleId === worker
          })
          if (!root) throw new Error(`Missing output for Threadly worker ${worker}`)
          // Manual chunk grouping can introduce host initialization after resolution.
          const files = new Set([root])
          for (const file of files) {
            const chunk = output[file]
            if (chunk?.type !== 'chunk') continue
            if (chunk.moduleIds.some(isHost)) {
              throw new Error(
                `Worker ${root} loads chunk ${file} containing host module ${host}. Check your chunk grouping.`,
              )
            }
            for (const dependency of [...chunk.imports, ...chunk.dynamicImports]) {
              files.add(dependency)
            }
          }
        }
      },
    },
  }
}
