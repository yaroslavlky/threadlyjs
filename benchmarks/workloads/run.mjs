import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { availableParallelism, cpus } from 'node:os'
import process from 'node:process'
import { documentation, flags } from './inputs.mjs'
import { previewServer } from './preview.mjs'

const workload = process.argv[2]
if (!['preview', 'svg'].includes(workload)) {
  throw new Error('Choose preview or svg')
}

const smoke = process.argv.includes('--smoke')
const samples = smoke ? 1 : Number(process.env.THREADLY_BENCH_SAMPLES ?? 12)
if (!Number.isSafeInteger(samples) || samples < 1)
  throw new RangeError('Expected a positive sample count')
const warmups = smoke ? 0 : 3
const docs = workload === 'preview' ? documentation() : undefined
const inputs = docs ? docs.chapters : flags()
const files = smoke ? inputs.slice(0, 8) : inputs
assert(files.length > 0)

const sources = {
  main: ['main.mjs'],
  native: ['native.mjs', 'native-worker.mjs'],
  threadly: ['build.threadly.mjs'],
  piscina: ['piscina.mjs'],
}

function countLines(paths) {
  return paths
    .flatMap((path) => readFileSync(new URL(path, import.meta.url), 'utf8').split('\n'))
    .filter((line) => line.trim()).length
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const modes = Object.keys(sources)
const results = Object.fromEntries(modes.map((mode) => [mode, []]))
const adapters = []
let server
let reference

try {
  for (const [mode, paths] of Object.entries(sources)) {
    const { build, close } = await import('./' + paths[0])
    adapters.push({ mode, build, close })
  }
  if (docs) server = await previewServer(docs.preview)

  for (let round = -warmups; round < samples; round++) {
    for (let offset = 0; offset < modes.length; offset++) {
      const { mode, build } = adapters[(Math.max(0, round) + offset) % modes.length]
      const run = async () => {
        const start = performance.now()
        const pages = await build(files)
        return { batchMs: performance.now() - start, pages }
      }
      const { pages, ...timing } = server ? await server.measure(run) : await run()
      if (!reference) {
        assert.equal(mode, 'main')
        assert.equal(pages.length, files.length)
        assert(pages.every((page) => page.includes(docs ? '<pre><code>' : '<svg')))
        reference = pages
      }
      assert.deepEqual(pages, reference, mode + ' returned different output')
      if (round >= 0) results[mode].push(timing)
    }
  }
} finally {
  await Promise.all([server?.close(), ...adapters.map((adapter) => adapter.close?.())])
}

const summary = {}
for (const mode of modes) {
  const rows = results[mode]
  summary[mode] = {
    lines: countLines(sources[mode]),
    medianBatchMs: median(rows.map((row) => row.batchMs)),
    ...(docs && {
      medianIdleMs: median(rows.map((row) => row.idleMs)),
      medianResponseMs: median(rows.map((row) => row.responseMs)),
      duringBuild: rows.filter((row) => row.duringBuild).length,
    }),
  }
}
const host = {
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0]?.model,
  parallelism: availableParallelism(),
}
console.log(
  JSON.stringify(
    {
      host,
      workload,
      smoke,
      samples,
      warmups,
      files: files.length,
      modules: smoke ? undefined : docs?.modules,
      summary,
      results,
    },
    null,
    2,
  ),
)
