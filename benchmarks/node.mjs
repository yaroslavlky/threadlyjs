import { availableParallelism, cpus, release } from 'node:os'
import { Worker } from 'node:worker_threads'
import { createTransport } from '@threadlyjs/runtime'
import { benchmark } from './runtime/suite.mjs'

const source = new URL('./runtime/worker.mjs', import.meta.url)
const start = process.cpuUsage()
const results = await benchmark({
  samples: Number(process.env.THREADLY_BENCH_SAMPLES ?? 100),
  source,
  createTransport,
  spawn(receive, fail) {
    const worker = new Worker(source, { workerData: { native: true } })
    worker.on('message', receive)
    worker.on('error', fail)
    return worker
  },
})
const host = {
  runtime: process.version,
  platform: process.platform,
  arch: process.arch,
  osRelease: release(),
  cpuModel: cpus()[0]?.model,
  availableParallelism: availableParallelism(),
  memoryUsage: process.memoryUsage(),
  resourceUsage: process.resourceUsage(),
  cpuUsage: process.cpuUsage(start),
}
console.log(JSON.stringify({ host, results }, null, 2))
