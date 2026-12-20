import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Worker } from 'node:worker_threads'
import processFile from './process-file.mjs'

export async function previewServer(file) {
  const expected = processFile(file)
  let active = false
  const server = createServer((_, response) => {
    response.setHeader('X-Build-Active', String(active))
    response.end(processFile(file))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const client = new Worker(new URL('./client.mjs', import.meta.url), {
    workerData: 'http://127.0.0.1:' + server.address().port + '/preview/filter.js',
  })

  async function request() {
    const reply = once(client, 'message')
    client.postMessage('preview')
    const [{ html, ...timing }] = await reply
    assert.equal(html, expected)
    return timing
  }

  return {
    async measure(build) {
      const idle = await request()
      active = true
      const preview = request()
      const batch = build().finally(() => {
        active = false
      })
      const [result, timing] = await Promise.all([batch, preview])
      return { ...result, ...timing, idleMs: idle.responseMs }
    },
    async close() {
      await client.terminate()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
