import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'DOM handles keep independent permissions and revocation across tasks and actors in %s',
  async (engine) => {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? chrome : {},
    )

    const outDir = await mkdtemp(join(tmpdir(), 'threadly-primitives-'))
    const config = {
      configFile: resolve('examples/browser/vite.config.ts'),
      logLevel: 'silent' as const,
      build: { outDir, rollupOptions: { input: 'tests/browser/primitives.html' } },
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

        await page.goto(server.resolvedUrls!.local[0] + 'tests/browser/primitives.html')
        const output = page.locator('output')
        await expect
          .poll(async () => errors[0] ?? (await output.textContent()), { timeout: 20000 })
          .toBeTruthy()

        expect(errors).toEqual([])
        expect(JSON.parse((await output.textContent())!)).toEqual({
          initial: 'Threadly primitives',
          titles: ['Threadly primitives', 'Threadly primitives'],
          path: '/tests/browser/primitives.html',
          batch: ['Shared text', 'Shared text'],
          denied: 'Browser writes are disabled',
          revokedActor: 'Browser DOM bridge closed',
          revokedTask: 'Browser DOM bridge closed',
          recovered: 'Shared text',
          reusedWorker: true,
        })
        expect(await page.locator('#target').textContent()).toBe('Shared text')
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
