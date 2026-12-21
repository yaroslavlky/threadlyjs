import { browserWorker } from '@threadlyjs/browser'

const button = document.querySelector('button')!
const output = document.querySelector('output')!
const page = window as typeof window & { gtag: (command: string, name: string) => void }

function reportError(error: unknown) {
  button.disabled = true
  output.textContent = error instanceof Error ? error.message : String(error)
}

async function start() {
  const session = browserWorker<void, unknown[]>(
    () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    {
      events: true,
      scripts: [new URL('./tag.js?no-inline', import.meta.url)],
      forward: ['gtag'],
    },
  )

  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) void session.dispose()
  })

  await session.ready

  button.disabled = false
  output.textContent = 'Ready for a click'

  // The worker's document listener receives the click before it bubbles to window.
  window.addEventListener('click', async (event) => {
    if (event.target !== button || button.disabled) return

    button.disabled = true

    try {
      page.gtag('event', 'demo_click')
      const events = await session.run()

      output.textContent = JSON.stringify(events, null, 2)
      button.disabled = false
    } catch (error) {
      reportError(error)
      await session.dispose()
    }
  })
}

start().catch(reportError)
