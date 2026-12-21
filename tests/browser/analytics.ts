import { browserWorker } from '@threadlyjs/browser'

const tagUrl = new URL('./analytics-tag.js?no-inline', import.meta.url)
const page = window as typeof window & {
  ym: (...args: unknown[]) => void
  gtag: (...args: unknown[]) => void
  dataLayer: unknown[]
}

Object.assign(window, { pageOnly: 'host' })

const marker = document.createElement('script')
marker.type = 'application/json'
marker.id = 'analytics-marker'
document.body.append(marker)

const original: unknown[] = []
document.documentElement.setAttribute('data-tag', 'local')
page.dataLayer = original
sessionStorage.setItem('session', 'local-test')

const session = browserWorker<string, unknown>(
  () => new Worker(new URL('./analytics-worker.ts', import.meta.url), { type: 'module' }),
  {
    storage: true,
    cookies: true,
    events: true,
    scripts: [tagUrl],
    forward: ['ym', 'gtag', 'dataLayer.push'],
  },
)

async function exercise() {
  try {
    page.ym(1, 'init')
    page.dataLayer.push({ event: 'view' })
    page.gtag('event', 'open')

    const initial = await session.run('calls')
    const environment = await session.run('environment')

    marker.remove()

    const button = document.querySelector('button')!
    button.click()
    button.click()
    page.gtag('event', 'close')

    const final = await session.run('calls')

    return { initial, environment, final }
  } finally {
    await session.dispose()
  }
}

const result = await exercise()

document.querySelector('output')!.textContent = JSON.stringify({
  ...result,
  restored:
    !('ym' in window) &&
    !('gtag' in window) &&
    page.dataLayer === original &&
    original.push === Array.prototype.push,
})
