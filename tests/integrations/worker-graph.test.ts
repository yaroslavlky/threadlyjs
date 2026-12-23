import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import threadly from '@threadlyjs/unplugin'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import { build, createServer } from 'vite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let root: string
let input: string
let library: string

beforeEach(async () => {
  root = await mkdtemp(resolve('tests/.worker-graph-'))
  input = join(root, 'app.mjs')
  library = join(root, 'lib.mjs')
  await writeFile(
    input,
    `
    import { thread, shutdown } from '@threadlyjs/core'
    import { f } from './lib.mjs'

    globalThis.hostStarts = (globalThis.hostStarts ?? 0) + 1
    export const step = 2
    export const task = thread(x => f(x))
    export { shutdown }
  `,
  )
  await writeFile(library, 'export const f = x => x + 2')
})

afterEach(() => rm(root, { recursive: true, force: true }))

describe.each(['rollup', 'rolldown'] as const)('%s worker graph', (adapter) => {
  async function bundle() {
    const options = { input, external: ['@threadlyjs/core'], onwarn() {} }
    const resolver = {
      name: 'fixture',
      resolveId(id: string, importer: string | undefined) {
        if (id === '@host') return input
        if (id === './app.mjs' && importer === library) return '\0pure'
      },
      load(id: string) {
        if (id === '\0pure') return 'export const step = 2'
      },
    }
    return adapter === 'rollup'
      ? rollup({ ...options, preserveSymlinks: true, plugins: [threadly.rollup(), resolver] })
      : rolldown({
          ...options,
          resolve: { symlinks: false },
          plugins: [threadly.rolldown(), resolver],
        })
  }

  async function generate() {
    const build = await bundle()
    try {
      await build.generate({ format: 'es' })
    } finally {
      await build.close()
    }
  }

  it('recognizes the host behind a preserved file symlink', async () => {
    await mkdir(join(root, 'node_modules'))
    await symlink(input, join(root, 'node_modules/linked.mjs'))
    await writeFile(join(root, 'node_modules/lib.mjs'), 'export const f = x => x')
    await writeFile(
      library,
      "import { step } from './node_modules/linked.mjs'\nexport const f = x => x + step",
    )
    await expect(generate()).rejects.toThrow(/Cannot import the host module.*linked.mjs/)
  })

  it('accepts a cycle between worker-safe dependencies', async () => {
    await writeFile(
      library,
      `
      import { odd } from './odd.mjs'
      export const f = n => n === 0 || odd(n - 1)
    `,
    )
    await writeFile(
      join(root, 'odd.mjs'),
      `
      import { f } from './lib.mjs'
      export const odd = n => n !== 0 && f(n - 1)
    `,
    )
    await generate()
  })

  it('rejects nested worker generation in a dependency', async () => {
    await writeFile(
      library,
      `
      import { thread } from '@threadlyjs/core'
      export const f = thread(x => x)
    `,
    )
    await expect(generate()).rejects.toThrow(/Nested Threadly worker/)
  })

  it('rejects a resolved path back to the host through a re-export', async () => {
    await writeFile(library, "export { f } from './bridge.mjs'")
    await writeFile(
      join(root, 'bridge.mjs'),
      "import { step } from '@host'\nexport const f = x => x + step",
    )
    await expect(generate()).rejects.toThrow(
      /Cannot import the host module.*lib.mjs.*bridge.mjs.*app.mjs/,
    )
  })

  it('uses the resolver for a redirected relative import and checks each output', async () => {
    await writeFile(
      library,
      "import { step } from './app.mjs'\nexport const f = x => [x + step, globalThis.hostStarts]",
    )
    const build = await bundle()
    try {
      const dir = join(root, 'out')
      await build.write({
        dir,
        format: 'es',
        entryFileNames: '[name].mjs',
        manualChunks(id: string) {
          if (id === library) return 'shared'
        },
      })
      const app = await import(pathToFileURL(join(dir, 'app.mjs')).href)
      try {
        expect(await app.task(5)).toEqual([7, undefined])
      } finally {
        await app.shutdown()
      }
      await expect(
        build.generate({
          format: 'es',
          manualChunks(id: string) {
            if (id === library || id === input) return 'mixed'
          },
        }),
      ).rejects.toThrow(/mixed.*app.mjs/)
    } finally {
      await build.close()
    }
  })
})

function viteConfig() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [threadly.vite()],
    resolve: { alias: { '@host': input } },
  }
}

it('guards the Vite worker build before emitting assets', async () => {
  await writeFile(library, "import { step } from '@host'\nexport const f = x => x + step")
  await expect(
    build({
      ...viteConfig(),
      build: { write: false, rolldownOptions: { input } },
    }),
  ).rejects.toThrow(/Cannot import the host module/)
})

it('rejects Vite dev back edges even when the dependency is cached before the worker', async () => {
  await writeFile(library, "import { step } from '@host'\nexport const f = x => x + step")
  const server = await createServer({
    ...viteConfig(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
  })
  try {
    await server.transformRequest('/app.mjs')
    await server.transformRequest('/lib.mjs')
    await expect(
      server.transformRequest('/app.mjs.threadly-worker.mjs?worker_file&type=module'),
    ).rejects.toThrow(/Cannot import the host module/)
  } finally {
    await server.close()
  }
})

it('checks worker-first Vite requests again after a dependency changes', async () => {
  const server = await createServer({
    ...viteConfig(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
  })
  try {
    await server.transformRequest('/app.mjs')
    await server.transformRequest('/app.mjs.threadly-worker.mjs?worker_file&type=module')
    expect((await server.transformRequest('/lib.mjs'))?.code).toContain('x + 2')

    await writeFile(library, "import { step } from '@host'\nexport const f = x => x + step")
    const graph = server.environments.client.moduleGraph
    graph.onFileChange(library)
    await expect(server.transformRequest('/lib.mjs')).rejects.toThrow(
      /Cannot import the host module/,
    )

    await writeFile(library, 'export const f = x => x + 3')
    graph.onFileChange(library)
    expect((await server.transformRequest('/lib.mjs'))?.code).toContain('x + 3')
  } finally {
    await server.close()
  }
})

it('keeps output validation scoped to each Rollup build when a plugin is reused', async () => {
  const plugins = [threadly.rollup()]
  const first = await rollup({ input, plugins, external: ['@threadlyjs/core'] })
  try {
    const second = await rollup({ input: library, plugins })
    await second.close()
    await expect(
      first.generate({
        format: 'es',
        manualChunks(id) {
          if (id === library || id === input) return 'mixed'
        },
      }),
    ).rejects.toThrow(/mixed.*app.mjs/)
  } finally {
    await first.close()
  }
})

it.each(['raw', 'url'])('allows Vite data imports with ?%s', async (query) => {
  await writeFile(
    library,
    `import source from './app.mjs?${query}'\nexport const f = () => source.length`,
  )
  await build({ ...viteConfig(), build: { write: false, rolldownOptions: { input } } })
  const server = await createServer({
    ...viteConfig(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
  })
  try {
    await server.transformRequest('/app.mjs')
    await server.transformRequest('/app.mjs.threadly-worker.mjs?worker_file&type=module')
    expect((await server.transformRequest('/lib.mjs'))?.code).toContain(query)
  } finally {
    await server.close()
  }
})

it('rejects a nested Threadly task in Vite development and production', async () => {
  await writeFile(
    library,
    `
    import { thread } from '@threadlyjs/core'
    export const f = thread(x => x)
  `,
  )
  await expect(
    build({ ...viteConfig(), build: { write: false, rolldownOptions: { input } } }),
  ).rejects.toThrow(/Nested Threadly worker/)
  const server = await createServer({
    ...viteConfig(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
  })
  try {
    await server.transformRequest('/app.mjs')
    await server.transformRequest('/lib.mjs')
    await expect(
      server.transformRequest('/app.mjs.threadly-worker.mjs?worker_file&type=module'),
    ).rejects.toThrow(/Nested Threadly worker/)
  } finally {
    await server.close()
  }
})
