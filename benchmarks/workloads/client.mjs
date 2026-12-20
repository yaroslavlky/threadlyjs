import { parentPort, workerData } from 'node:worker_threads'

// The client can start a request even when the server event loop is blocked.
parentPort.on('message', async () => {
  const start = performance.now()
  const response = await globalThis.fetch(workerData, {
    signal: globalThis.AbortSignal.timeout(60_000),
  })
  if (!response.ok) throw new Error('Preview failed: ' + response.status)
  const html = await response.text()
  const responseMs = performance.now() - start
  parentPort.postMessage({
    html,
    responseMs,
    duringBuild: response.headers.get('X-Build-Active') === 'true',
  })
})
