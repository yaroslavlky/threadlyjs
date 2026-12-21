import { browserWorker } from '@threadlyjs/browser'

const output = document.querySelector('output')!

if (!crossOriginIsolated) {
  output.textContent = 'Cross-origin isolation required'
} else {
  const session = browserWorker<string, string>(
    () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    { allowWrites: true },
  )

  try {
    output.textContent = await session.run('#status')
  } finally {
    await session.dispose()
  }
}
