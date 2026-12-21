import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test('a local analytics module receives startup calls and live events in a worker', async () => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })

  const outDir = await mkdtemp(join(tmpdir(), 'threadly-analytics-'))
  const config = {
    configFile: resolve('examples/browser/vite.config.ts'),
    logLevel: 'silent' as const,
    build: { outDir, rollupOptions: { input: 'tests/browser/analytics.html' } },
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

      await page.goto(server.resolvedUrls!.local[0] + 'tests/browser/analytics.html')
      const output = page.locator('output')
      await expect
        .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 12000 })
        .toBeTruthy()

      expect(errors).toEqual([])
      const environment = await page.evaluate(() => ({
        path: location.pathname,
        language: navigator.language,
        width: screen.width,
        cookie: document.cookie,
      }))

      expect(await page.evaluate(() => Reflect.get(window, 'pageOnly'))).toBe('host')
      expect(environment.cookie).toBe('visit=recorded')
      expect(await page.evaluate(() => localStorage.getItem('visitor'))).toBe('local-test')

      const initial = [['ym', 1, 'init'], { event: 'view' }, ['gtag', 'event', 'open']]

      expect(JSON.parse((await output.textContent())!)).toEqual({
        initial,
        environment,
        messages: ['sdk:ready', 'sdk:close'],
        final: [
          ...initial,
          ['document', 'click', false],
          ['window', 'click', false],
          ['window', 'click', false],
          ['gtag', 'event', 'close'],
        ],
        restored: true,
      })
    } finally {
      await server.close()
    }
  } finally {
    await browser.close()
    await rm(outDir, { recursive: true, force: true })
  }
}, 60000)
