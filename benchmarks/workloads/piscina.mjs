import { fileURLToPath } from 'node:url'
import { Piscina } from 'piscina'

const workers = new Piscina({
  filename: fileURLToPath(new URL('./process-file.mjs', import.meta.url)),
  minThreads: 4,
  maxThreads: 4,
})

export async function build(files) {
  return Promise.all(files.map((file) => workers.run(file)))
}

export const close = () => workers.destroy()
