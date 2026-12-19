import { dirname, extname, resolve } from 'node:path'
import type { Compilation } from '@threadly/compiler'
import type { UnpluginOptions } from 'unplugin'

type Setup = NonNullable<NonNullable<UnpluginOptions['esbuild']>['setup']>
type Worker = {
  filename: string
  output?: Pick<Compilation, 'workerCode' | 'workerMap'> | undefined
}

const assetPrefix = 'threadly-worker-asset:'

export function esbuildWorkerUrl(id: string): string {
  const asset = JSON.stringify(`${assetPrefix}${id}.mjs`)
  return `import asset from ${asset}; export default new URL(asset, import.meta.url);`
}

export function setupEsbuild(name: string, lookup: (id: string) => Worker | undefined): Setup {
  return (build) => {
    const namespace = `${name}-asset`
    build.onResolve({ filter: /^threadly-worker-asset:/ }, ({ path }) => ({
      path: path.slice(assetPrefix.length),
      namespace,
    }))
    build.onLoad({ filter: /./, namespace }, async ({ path }) => {
      const entry = lookup(path.slice(0, -4))
      if (!entry?.output) throw new Error('Missing Threadly worker source.')
      if (build.initialOptions.format !== 'esm')
        throw new Error('Threadly workers require esbuild format: "esm".')
      const options = { ...build.initialOptions }
      for (const key of [
        'entryPoints',
        'outfile',
        'outdir',
        'outbase',
        'splitting',
        'banner',
        'footer',
      ] as const)
        delete options[key]
      const sourceMap = Buffer.from(JSON.stringify(entry.output.workerMap)).toString('base64')
      const extension = extname(entry.filename)
      const loader =
        extension === '.tsx'
          ? 'tsx'
          : extension === '.jsx'
            ? 'jsx'
            : /\.[cm]?ts$/.test(extension)
              ? 'ts'
              : 'js'
      const { outputFiles, metafile, warnings } = await build.esbuild.build({
        ...options,
        bundle: true,
        format: 'esm',
        write: false,
        metafile: true,
        sourcemap: options.sourcemap ? 'inline' : false,
        plugins: options.plugins?.filter((plugin) => plugin.name !== name) ?? [],
        stdin: {
          contents: `${entry.output.workerCode}\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`,
          loader,
          resolveDir: dirname(entry.filename),
          sourcefile: entry.filename,
        },
      })
      const [asset] = outputFiles
      if (!asset || outputFiles.length !== 1) throw new Error('Expected one esbuild worker asset.')
      const workingDirectory = options.absWorkingDir ?? process.cwd()
      return {
        contents: asset.contents,
        loader: 'file',
        warnings,
        watchFiles: [
          entry.filename,
          ...Object.keys(metafile.inputs).map((id) => resolve(workingDirectory, id)),
        ],
      }
    })
  }
}
