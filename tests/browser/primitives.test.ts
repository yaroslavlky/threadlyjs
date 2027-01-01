import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'automatic and explicit DOM access preserve permissions and lifetimes under CSP in %s',
  async (engine) => {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? chrome : {},
    )

    const outDir = await mkdtemp(join(tmpdir(), 'threadly-primitives-'))
    const policy = "default-src 'self'; worker-src 'self'"
    const config = {
      configFile: resolve('examples/browser/vite.config.ts'),
      logLevel: 'silent' as const,
      build: { outDir, rollupOptions: { input: 'tests/browser/primitives.html' } },
      plugins: [
        {
          name: 'echo-worker-requests',
          configurePreviewServer(server: import('vite').PreviewServer) {
            server.middlewares.use('/tests/browser/echo', (request, response) => {
              request.pipe(response)
            })
          },
        },
      ],
    }

    try {
      await build(config)
      const server = await preview({
        ...config,
        preview: {
          host: '127.0.0.1',
          port: 0,
          headers: { 'Content-Security-Policy': policy },
        },
      })

      try {
        const page = await browser.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        const url = server.resolvedUrls!.local[0] + 'tests/browser/primitives.html'

        const isolatedResponse = await page.goto(url)
        expect(isolatedResponse?.headers()['content-security-policy']).toBe(policy)
        expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
        const output = page.locator('output')
        await expect
          .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 20000 })
          .toBeTruthy()

        expect(errors).toEqual([])
        expect(JSON.parse((await output.textContent())!)).toEqual({
          apis: {
            fetch: 'from worker',
            echo: 'from XHR',
            aborted: 'AbortError',
            file: true,
            db: true,
            online: 'boolean',
            native: 'function',
          },
          isolated: 'Expected the same worker',
          fresh: 'isolated: Shared text',
          automatic: {
            direct: 'direct: Initial text',
            concurrent: ['a: Initial text', 'b: Initial text'],
            live: ['first: Shared text', 'second: Shared text'],
            blocked: [
              'Browser writes are disabled',
              'Browser cookies are disabled',
              'Browser storage is disabled',
            ],
            expired: 'Browser DOM bridge closed',
            leaked: false,
            cancellation: 'Cancelled DOM task',
            expiredAfterAbort: 'Browser DOM bridge closed',
          },
          initial: 'Threadly primitives',
          titles: ['Threadly primitives', 'Threadly primitives'],
          path: '/tests/browser/primitives.html',
          batch: ['Shared text', 'Shared text'],
          denied: 'Browser writes are disabled',
          revokedActor: 'Browser DOM bridge closed',
          revokedTask: 'Browser DOM bridge closed',
          recovered: 'Shared text',
          workerSequence: [1, 2, 3],
        })
        expect(await page.locator('#target').textContent()).toBe('Shared text')
        await page.close()

        const ordinaryPage = await browser.newPage()
        await ordinaryPage.route(url, async (route) => {
          const response = await route.fetch()
          const headers = response.headers()
          delete headers['cross-origin-embedder-policy']
          await route.fulfill({ response, headers })
        })
        const ordinaryResponse = await ordinaryPage.goto(url)
        expect(ordinaryResponse?.headers()['content-security-policy']).toBe(policy)
        expect(await ordinaryPage.evaluate(() => crossOriginIsolated)).toBe(false)
        await expect
          .poll(() => ordinaryPage.locator('output').textContent(), { timeout: 8000 })
          .toBe(
            JSON.stringify({
              blocked: 'Browser workers require a cross-origin isolated page with shared memory',
              ordinary: 42,
            }),
          )
        await ordinaryPage.close()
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
