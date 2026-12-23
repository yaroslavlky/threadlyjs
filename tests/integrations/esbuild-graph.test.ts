import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import threadly from '@threadlyjs/unplugin/esbuild'
import { build, context, type BuildOptions, type BuildResult, type Plugin } from 'esbuild'
import { expect, test } from 'vitest'

const parent = fileURLToPath(new URL('.', import.meta.url))
const app = `
import { thread, shutdown } from '@threadlyjs/core'
import { isMainThread } from 'node:worker_threads'
import { calculate } from './helper.mjs'

export const step = 2
console.log('host', isMainThread)
if (isMainThread) {
  const task = thread(value => calculate(value))
  try {
    console.log(await task(5))
  } finally {
    await shutdown()
  }
}
`

async function fixture() {
  const root = await mkdtemp(join(parent, '.threadly-esbuild-'))
  await writeFile(join(root, 'app.mjs'), app)
  const outdir = join(root, 'out')
  return {
    root,
    outdir,
    helper: (source: string) => writeFile(join(root, 'helper.mjs'), source),
    remove: () => rm(root, { recursive: true, force: true }),
    options: {
      absWorkingDir: root,
      entryPoints: ['app.mjs'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      external: ['@threadlyjs/core'],
      logLevel: 'silent',
      outdir,
      outExtension: { '.js': '.mjs' },
    } satisfies BuildOptions,
  }
}

test.each(['', '?loader-variant'])(
  'rejects a resolved worker path to the host (%s)',
  async (suffix) => {
    const project = await fixture()
    const resolveHost: Plugin = {
      name: 'host-alias',
      setup(build) {
        build.onResolve({ filter: /^@app$/ }, () => ({
          path: join(project.root, 'app.mjs'),
          suffix,
        }))
      },
    }

    try {
      await project.helper(`
import { step } from '@app'
export const calculate = value => value + step
`)
      await expect(
        build({ ...project.options, plugins: [resolveHost, threadly()] }),
      ).rejects.toThrow(/worker.*helper\.mjs.*app\.mjs/s)
      await expect(readdir(project.outdir)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await project.remove()
    }
  },
)

test('loads a virtual dependency with the same path as the separate host file', async () => {
  const project = await fixture()
  const virtual: Plugin = {
    name: 'virtual-step',
    setup(build) {
      build.onResolve({ filter: /^@app$/ }, () => ({
        namespace: 'step',
        path: join(project.root, 'app.mjs'),
      }))
      build.onLoad({ filter: /.*/, namespace: 'step' }, () => ({
        contents: 'export const step = 2',
      }))
    },
  }

  try {
    await project.helper(`
import { step } from '@app'
export const calculate = value => value + step
`)
    await build({ ...project.options, plugins: [virtual, threadly()] })
    const stdout = execFileSync(process.execPath, ['out/app.mjs'], {
      cwd: project.root,
      encoding: 'utf8',
      timeout: 10_000,
    })
    expect(stdout.trim()).toBe('host true\n7')
  } finally {
    await project.remove()
  }
})

test('revalidates a worker-only file and recovers after a rejected watch rebuild', async () => {
  const project = await fixture()
  const workerHelper = join(project.root, 'worker-helper.mjs')
  const safe = 'export const calculate = value => value + 2'
  const builds: BuildResult[] = []
  const watchWorker: Plugin = {
    name: 'watch-worker',
    setup(build) {
      if (build.initialOptions.stdin) {
        build.onResolve({ filter: /^\.\/helper\.mjs$/ }, () => ({ path: workerHelper }))
        build.onResolve({ filter: /^@app$/ }, () => ({ path: join(project.root, 'app.mjs') }))
      } else {
        build.onEnd((result) => {
          builds.push(result)
        })
      }
    },
  }
  const buildContext = await context({
    ...project.options,
    plugins: [watchWorker, threadly()],
    write: false,
  })

  try {
    await project.helper(safe)
    await writeFile(workerHelper, safe)
    await buildContext.watch()
    await expect.poll(() => builds.at(0)?.errors).toEqual([])

    await writeFile(
      workerHelper,
      `
export const calculate = async value => value + (await import('@app')).step
`,
    )
    await expect
      .poll(() => builds.at(1)?.errors.map(({ text }) => text))
      .toEqual([expect.stringMatching(/worker.*worker-helper\.mjs.*app\.mjs/s)])

    await writeFile(workerHelper, safe)
    await expect.poll(() => builds.at(2)?.errors).toEqual([])
  } finally {
    await buildContext.dispose()
    await project.remove()
  }
})

test('rejects a worker dependency that needs its own extraction', async () => {
  const project = await fixture()
  try {
    await project.helper(`
      import { thread } from '@threadlyjs/core'
      export const calculate = thread(value => value + 1)
    `)
    await expect(build({ ...project.options, plugins: [threadly()] })).rejects.toThrow(
      /Nested Threadly worker/,
    )
  } finally {
    await project.remove()
  }
})
