import process from 'node:process'
import { build } from 'esbuild'
import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFile } from 'node:fs/promises'

// Both checkouts need built memory/runtime packages. Bundle the same internal codec
// entry with identical settings; no worker startup, cloning or JPEG work is timed.
const baselineRoot = process.argv[2]
if (!baselineRoot)
  throw new Error('Usage: node benchmarks/codec/compare.mjs <baseline checkout> [output]')
const count = Number(process.env.CODEC_ITERATIONS || 50_000)
const roots = { baseline: resolve(baselineRoot), candidate: process.cwd() }
const codecs = {}
for (const [name, root] of Object.entries(roots)) {
  const outfile = resolve(root, 'packages/core/dist/codec-profile.mjs')
  await build({
    entryPoints: [resolve(root, 'packages/core/src/worker/codec.ts')],
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    target: 'node24',
    outfile,
  })
  codecs[name] = await import(pathToFileURL(outfile))
}
const bytes = new Uint8Array(4096)
const task = {
  input: bytes,
  edits: [
    ['resize', { w: 256 }],
    ['blur', 3],
  ],
  output: { mime: 'image/jpeg', options: { quality: 85 } },
}
function workload(codec, iterations) {
  let total = 0
  for (let i = 0; i < iterations; i++) {
    const input = { count: 0, values: codec.pack([task]) }
    const decoded = codec.decodeCall(input)
    const result = codec.packResult(bytes, decoded.values ?? [...decoded.captures, ...decoded.args])
    total += codec.unpackResult(result, input.values).byteLength
  }
  if (total !== iterations * bytes.byteLength) throw new Error('Codec result mismatch')
}
for (const codec of Object.values(codecs)) workload(codec, 10_000)
const results = []
for (let round = 0; round < 8; round++) {
  for (const name of round % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
    const cpu = process.threadCpuUsage()
    const started = performance.now()
    workload(codecs[name], count)
    const ms = performance.now() - started
    const used = process.threadCpuUsage(cpu)
    const cpuMs = (used.user + used.system) / 1000
    results.push({ name, round, ms, cpuMs })
    console.log(JSON.stringify(results.at(-1)))
  }
}
if (process.argv[3])
  await writeFile(
    process.argv[3],
    JSON.stringify({ node: process.version, count, results }, null, 2) + '\n',
  )
