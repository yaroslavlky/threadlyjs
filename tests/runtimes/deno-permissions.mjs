import { createTransport } from '@threadlyjs/runtime'

const worker = createTransport(
  () =>
    new Worker(new URL('./permissions-worker.mjs', import.meta.url), {
      type: 'module',
      deno: { permissions: 'none' },
    }),
)
try {
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('permission probe timed out')), 5000)
    worker.listen((message) => {
      clearTimeout(timer)
      resolve(message)
    }, reject)
  })
  if (response.permission !== 'denied' || response.name !== 'NotCapable') {
    throw new Error(`expected denied read, got ${JSON.stringify(response)}`)
  }
  console.log('worker read permission was denied as requested')
} finally {
  await worker.terminate()
  await worker.terminate()
}
