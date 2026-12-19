import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { dev } from 'astro'
import { chromium } from 'playwright'
import threadly from '@threadlyjs/unplugin/vite'
import { expect, test, vi, afterEach } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
})

test('Astro renders on the server and starts a worker only on the client after hydration and reload', async () => {
  // Astro omits the HTTP server middleware under Vitest and disables HMR in test mode.
  vi.stubEnv('VITEST', undefined)
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('ASTRO_TELEMETRY_DISABLED', '1')
  const root = await mkdtemp(resolve('tests/astro-fixture-'))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    await mkdir(join(root, 'src/pages'), { recursive: true })
    const client = join(root, 'src/calculate.ts')
    const source = `import { thread, shutdown } from '@threadlyjs/core'

export const multiply = thread((value: number) => value * 10)
export { shutdown }`
    await writeFile(client, source)
    await writeFile(
      join(root, 'src/pages/index.astro'),
      `---
import { multiply } from '../calculate'
const initial = typeof multiply === 'function' ? 'ready' : 'error'
---
<threadly-demo data-input="3">{initial}</threadly-demo>
<script>
  import { multiply, shutdown } from '../calculate'

  class Demo extends HTMLElement {
    async connectedCallback() {
      try {
        this.textContent = String(await multiply(Number(this.dataset.input)))
      } finally {
        await shutdown()
      }
    }
  }

  customElements.define('threadly-demo', Demo)
</script>`,
    )
    const server = await dev({
      root,
      logLevel: 'silent',
      devToolbar: { enabled: false },
      server: { host: '127.0.0.1', port: 0 },
      vite: { plugins: [threadly()] },
    })
    try {
      const url = 'http://127.0.0.1:' + server.address.port + '/'
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const response = await page.goto(url)
      expect(await response.text()).toContain('>ready</threadly-demo>')
      const value = () => errors[0] ?? page.locator('threadly-demo').textContent()
      await expect.poll(value, { timeout: 10000 }).toBe('30')
      await writeFile(client, source.replace('* 10', '* 20'))
      await expect.poll(value, { timeout: 10000 }).toBe('60')
      expect(errors).toEqual([])
    } finally {
      await server.stop()
    }
  } finally {
    await browser.close()
    await rm(root, { recursive: true, force: true })
  }
}, 45000)
