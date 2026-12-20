import { pool, thread } from '@threadlyjs/core'
import processFile from './process-file.mjs'

const processInWorker = thread((file) => processFile(file))
const workers = pool({ size: 4, maxQueue: 1024, idleMs: 300_000 })

export async function build(files) {
  return Promise.all(files.map((file) => workers.run(processInWorker, [file])))
}

export const close = () => workers.close()
