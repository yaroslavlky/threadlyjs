import type { Plugin } from 'vite'
import { checkImports } from './graph.js'
import { hostMatcher } from './identity.js'
import { clean, workerId } from './requests.js'

export function viteHostMatcher(host: string) {
  const isHost = hostMatcher(host)
  return (id: string | undefined) => {
    if (!id || /[?&](?:raw|url)(?:&|$)/.test(id)) return false
    return isHost(id)
  }
}

export function devWorkerImports(
  name: string,
  workers: ReadonlyMap<string, { filename: string }>,
): Plugin {
  return {
    name: `${name}:worker-imports`,
    transform: {
      // Vite updates the resolved graph in its import analysis transform.
      order: 'post',
      handler(_code, id) {
        if (this.environment.mode !== 'dev' || !workers.size) return
        const graph = this.environment.moduleGraph
        const module = graph.getModuleById(id)
        if (!module) return

        // Dependencies may be cached before the worker or reloaded after it.
        const importers = new Set([module])
        for (const importer of importers) {
          const key = importer.id
          if (key && /[?&]worker_file(?:&|$)/.test(key)) {
            const entry = workers.get(clean(key))
            if (!entry) continue
            checkImports(key, viteHostMatcher(entry.filename), (source) => {
              if (workers.has(workerId(source))) {
                throw new Error(`Nested Threadly worker in ${key}: ${source}`)
              }
              const dependencies = graph.getModuleById(source)?.importedModules ?? []
              return Array.from(dependencies, (child) => child.id ?? child.url)
            })
          } else {
            for (const parent of importer.importers) importers.add(parent)
          }
        }
      },
    },
  }
}
