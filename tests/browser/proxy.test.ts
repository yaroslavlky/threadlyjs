import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'DOM proxies preserve identity, layout and host permissions in %s',
  async (engine) => {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? chrome : {},
    )

    const outDir = await mkdtemp(join(tmpdir(), 'threadly-proxy-'))
    const config = {
      configFile: resolve('tests/browser/proxy.vite.ts'),
      logLevel: 'silent' as const,
      build: { outDir, rollupOptions: { input: 'tests/browser/proxy.html' } },
    }

    try {
      await build(config)
      const server = await preview({
        ...config,
        preview: {
          host: '127.0.0.1',
          port: 0,
          headers: { 'Content-Security-Policy': "default-src 'self'; worker-src 'self'" },
        },
      })

      try {
        const page = await browser.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))

        const requests: string[] = []
        await page.route('**/detached-track', async (route) => {
          requests.push(route.request().url())
          await route.abort()
        })
        await page.addInitScript(() => {
          customElements.define(
            'threadly-custom',
            class extends HTMLElement {
              constructor() {
                super()
                throw new Error('A custom element ran during detached parsing')
              }
            },
          )
        })
        const beacons: (string | null)[] = []
        await page.route('**/threadly-beacon', async (route) => {
          beacons.push(route.request().postData())
          await route.fulfill({ status: 204 })
        })

        await page.goto(server.resolvedUrls!.local[0] + 'tests/browser/proxy.html')
        const output = page.locator('output')
        await expect
          .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 20000 })
          .toBeTruthy()

        expect(errors).toEqual([])
        expect(JSON.parse((await output.textContent())!)).toEqual({
          rendered: {
            beacon: true,
            image: { width: 2, height: 3, matches: true, detached: true },
            types: [true, true, true, true, false, false],
            hasMethods: true,
            sameNode: true,
            sameDocument: true,
            display: 'block',
            layout: { matches: 1100, width: 160, json: 160 },
            iterated: ['first', 'second', 'created'],
            visited: ['0-first', '1-second', '2-created'],
          },
          tree: {
            forms: true,
            retained: true,
            writes: true,
            native: true,
            local: true,
            live: true,
            rejected: [true, true, true, true, true],
            blocked: true,
          },
          restricted: { write: true, append: true, cookies: true, storage: true, text: 'Second' },
          before: 'Threadly DOM proxy',
          revoked: true,
          events: { sibling: 0, clicked: 1, removed: 1 },
          disabled: { blocked: true, count: 0 },
        })

        await expect.poll(() => beacons).toEqual(['local-event'])
        expect(await page.locator('button').allTextContents()).toEqual([
          'Second',
          'Created in a worker',
        ])
        expect(await page.locator('div:has(strong.name)').textContent()).toBe('Updated!')
        expect(requests).toEqual([])
        const button = page.locator('#created.primary.active')
        expect(await button.getAttribute('data-source')).toBe('thread')
        expect(await button.getAttribute('aria-pressed')).toBe('true')
      } finally {
        await server.close()
      }
    } finally {
      await browser.close()
      await rm(outDir, { recursive: true, force: true })
    }
  },
  60000,
)
