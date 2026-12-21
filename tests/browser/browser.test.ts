import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'dedicated DOM bridge in %s with CSP, isolation and disposal',
  async (engine) => {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? chrome : {},
    )

    const outDir = await mkdtemp(join(tmpdir(), 'threadly-browser-'))
    const config = {
      configFile: resolve('examples/browser/vite.config.ts'),
      logLevel: 'silent' as const,
      build: {
        outDir,
        rollupOptions: { input: ['examples/browser/index.html', 'tests/browser/fixture.html'] },
      },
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
        const base = server.resolvedUrls!.local[0]!
        const page = await browser.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))

        await page.goto(base + 'examples/browser/index.html')
        const output = page.locator('output')

        await expect
          .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 8000 })
          .toBe('Threadly browser bridge / P')
        expect(await page.locator('#status').textContent()).toBe('Updated by a worker')

        await page.goto(base + 'tests/browser/fixture.html')

        await expect
          .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 8000 })
          .toBeTruthy()
        expect(errors).toEqual([])
        expect(JSON.parse((await output.textContent())!)).toEqual({
          result: {
            busy: 'WORKER_BUSY',
            before: ['Привет 🌍', 'P', 'First', false],
            after: ['Привет 🌍', 'P', 'Second', true],
            page: {
              URL: page.url(),
              readyState: expect.stringMatching(/^(interactive|complete)$/),
              visibilityState: await page.evaluate(() => document.visibilityState),
              hidden: await page.evaluate(() => document.hidden),
              head: 'HEAD',
              body: 'BODY',
              sameHead: true,
              sameBody: true,
              sameTarget: true,
              missingId: null,
            },
            denied: 'Error',
            unchanged: 'Second',
            invalid: 'SyntaxError',
            missing: null,
            limit: 'RangeError',
            overflow: 'RangeError',
            recovered: ['Привет 🌍', 'P', 'Third', true],
            pending: 'WORKER_CLOSED',
            closed: 'WORKER_CLOSED',
            main: 'Error',
            options: 'RangeError',
          },
          timeout: 'TimeoutError',
        })

        await page.route('**/fixture.html', async (route) => {
          const response = await route.fetch()
          const headers = response.headers()
          delete headers['cross-origin-embedder-policy']
          await route.fulfill({ response, headers })
        })

        await page.reload()

        expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
        await expect.poll(() => output.textContent(), { timeout: 8000 }).toBe('{"result":"Error"}')
        expect(errors).toEqual([])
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
