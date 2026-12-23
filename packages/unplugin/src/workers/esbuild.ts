import { readFile } from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import type { Compilation, CompileOptions } from '@threadlyjs/compiler'
import { compileForBundler } from '@threadlyjs/compiler/bundler'
import type { Metafile, Plugin } from 'esbuild'
import type { UnpluginOptions } from 'unplugin'
import { checkImports } from './graph.js'
import { hostMatcher } from './identity.js'

export type WorkerEntry = {
  filename: string
  settings: CompileOptions
  output?: Pick<Compilation, 'workerCode' | 'workerMap'> | undefined
}

type Setup = NonNullable<NonNullable<UnpluginOptions['esbuild']>['setup']>

const assetPrefix = 'threadly-worker-asset:'

export function esbuildWorkerUrl(id: string): string {
  const asset = JSON.stringify(`${assetPrefix}${id}.mjs`)
  return `import asset from ${asset}; export default new URL(asset, import.meta.url);`
}

function workerLoader(filename: string) {
  const extension = extname(filename)
  if (extension === '.tsx') return 'tsx'
  if (extension === '.jsx') return 'jsx'
  return /\.[cm]?ts$/.test(extension) ? 'ts' : 'js'
}

function validateWorker(metafile: Metafile, filename: string, hostIds: Set<string>) {
  const outputs = Object.values(metafile.outputs)
  const [output] = outputs
  const root = output?.entryPoint
  if (!root || outputs.length !== 1) {
    throw new Error(`Missing esbuild worker output metadata for ${filename}.`)
  }

  // The stdin entry has the host's filename for resolution and source maps.
  checkImports(
    root,
    (id) => id === root || hostIds.has(id),
    (id) => {
      const input = metafile.inputs[id]
      if (!input) throw new Error(`Missing esbuild worker input metadata for ${id}.`)
      return input.imports.filter((edge) => !edge.external).map((edge) => edge.path)
    },
  )

  for (const id of Object.keys(output.inputs)) {
    if (id !== root && hostIds.has(id)) {
      throw new Error(`Threadly esbuild worker output for ${filename} contains its host: ${id}.`)
    }
    if (!metafile.inputs[id]) {
      throw new Error(`Missing esbuild worker input metadata for ${id}.`)
    }
  }
}

export function setupEsbuild(name: string, lookup: (id: string) => WorkerEntry | undefined): Setup {
  return (build) => {
    const namespace = `${name}-asset`
    build.onResolve({ filter: /^threadly-worker-asset:/ }, ({ path }) => ({
      path: path.slice(assetPrefix.length),
      namespace,
    }))

    build.onLoad({ filter: /./, namespace }, async ({ path }) => {
      const entry = lookup(path.slice(0, -4))
      if (!entry?.output) throw new Error('Missing Threadly worker source.')
      if (build.initialOptions.format !== 'esm') {
        throw new Error('Threadly workers require esbuild format: "esm".')
      }

      const options = { ...build.initialOptions }
      for (const key of [
        'entryPoints',
        'outfile',
        'outdir',
        'outbase',
        'splitting',
        'banner',
        'footer',
      ] as const) {
        delete options[key]
      }

      const sourceMap = Buffer.from(JSON.stringify(entry.output.workerMap)).toString('base64')
      const watchFiles = new Set([entry.filename])
      const hostIds = new Set<string>()
      const isHost = hostMatcher(entry.filename)
      const observeFiles: Plugin = {
        name: `${name}-worker-files`,
        setup(child) {
          child.onLoad({ filter: /./, namespace: 'file' }, ({ path, suffix, with: attributes }) => {
            watchFiles.add(path)
            if (!isHost(path)) return

            // Metadata can decorate IDs with attributes; use the native file path instead.
            if (Object.keys(attributes).length) {
              throw new Error(
                `Threadly esbuild worker for ${entry.filename} imports its host with attributes: ${path}.`,
              )
            }
            hostIds.add(path + suffix)
          })
        },
      }

      // Run after user loaders. Only inspect ordinary files that esbuild would read itself.
      const checkNested: Plugin = {
        name: `${name}-worker-dependencies`,
        setup(child) {
          child.onLoad({ filter: /\.[cm]?[jt]sx?$/, namespace: 'file' }, async ({ path }) => {
            if (isHost(path) || /[/\\]node_modules[/\\]/.test(path)) return
            const loader = options.loader?.[extname(path)] ?? workerLoader(path)
            if (!['js', 'ts', 'jsx', 'tsx'].includes(loader)) return
            const contents = await readFile(path, 'utf8')
            if (compileForBundler(contents, path, '', entry.settings)) {
              throw new Error(`Nested Threadly worker in ${entry.filename}: ${path}`)
            }
            return { contents, loader, resolveDir: dirname(path) }
          })
        },
      }

      try {
        const { outputFiles, metafile, warnings } = await build.esbuild.build({
          ...options,
          bundle: true,
          format: 'esm',
          write: false,
          metafile: true,
          absPaths: [...new Set([...(options.absPaths ?? []), 'metafile' as const])],
          sourcemap: options.sourcemap ? 'inline' : false,
          // The worker imports dependencies, never recursively transforms them into workers.
          plugins: [
            observeFiles,
            ...(options.plugins?.filter((plugin) => plugin.name !== name) ?? []),
            checkNested,
          ],
          stdin: {
            contents: `${entry.output.workerCode}\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`,
            loader: workerLoader(entry.filename),
            resolveDir: dirname(entry.filename),
            sourcefile: entry.filename,
          },
        })

        const [asset] = outputFiles
        if (!asset || outputFiles.length !== 1) {
          throw new Error('Expected one esbuild worker asset.')
        }
        validateWorker(metafile, entry.filename, hostIds)
        return {
          contents: asset.contents,
          loader: 'file',
          warnings,
          watchFiles: [...watchFiles],
        }
      } catch (error) {
        // Keep watching the files that could fix a rejected worker build.
        return {
          errors: [{ text: error instanceof Error ? error.message : String(error), detail: error }],
          watchFiles: [...watchFiles],
        }
      }
    })
  }
}
