import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, createServer, preview } from 'vite'
import { expect, test } from 'vitest'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'built Vite example runs in %s with CSP and both isolation modes',
  async (engine) => {
    const root = resolve('examples/vite')
    const outDir = await mkdtemp(join(tmpdir(), 'threadly-vite-'))
    const config = { root, base: '/threadly/', logLevel: 'silent' as const, build: { outDir } }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? { channel: 'chrome' } : {},
    )
    try {
      await build(config)
      const assets = join(outDir, 'assets')
      const scripts = (await readdir(assets)).filter((name) => name.endsWith('.js'))
      expect(scripts.some((name) => name.includes('threadly-worker'))).toBe(true)
      for (const script of scripts) {
        expect(await readFile(join(assets, script), 'utf8')).not.toMatch(
          /@babel\/parser|ThreadlyCompileError|node:worker_threads/,
        )
      }
      const server = await preview({
        ...config,
        preview: {
          port: 0,
          host: '127.0.0.1',
          headers: { 'Content-Security-Policy': "default-src 'self'; worker-src 'self'" },
        },
      })
      try {
        for (const isolated of [true, false]) {
          const page = await browser.newPage()
          const errors: string[] = []
          page.on('pageerror', (error) => errors.push(error.message))
          if (!isolated) {
            await page.route('**/*', async (route) => {
              const response = await route.fetch()
              const headers = response.headers()
              delete headers['cross-origin-embedder-policy']
              await route.fulfill({ response, headers })
            })
          }
          await page.goto(server.resolvedUrls!.local[0]!)
          expect(await page.evaluate(() => crossOriginIsolated)).toBe(isolated)
          await expect
            .poll(async () => errors[0] ?? (await page.locator('output').textContent()), {
              timeout: 8000,
            })
            .toBe(
              JSON.stringify({
                sum: 30,
                sequence: [55, 89, 144],
                progress: isolated ? '2' : 'isolation required',
                players: isolated ? ['Alex', 'Sam'] : undefined,
                history: isolated ? [0, 2] : undefined,
                next: 1,
              }),
            )
          expect(errors).toEqual([])
          await page.close()
        }
      } finally {
        await server.close()
      }
    } finally {
      await browser.close()
      await rm(outDir, { recursive: true, force: true })
    }
  },
  30000,
)

test('the exposure app recovers from a bad file and counts visible pixels in a worker', async () => {
  const server = await createServer({
    root: resolve('examples/exposure'),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  })
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    await server.listen()
    const page = await browser.newPage()
    await page.goto(server.resolvedUrls!.local[0]!)
    const input = page.getByLabel('Choose image')
    const status = page.locator('[role=status]')
    await input.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.of(0) })
    await expect.poll(() => status.textContent()).toContain('Error')
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 3
      canvas.height = 1
      const context = canvas.getContext('2d')!
      context.fillRect(0, 0, 1, 1)
      context.fillStyle = 'white'
      context.fillRect(1, 0, 1, 1)
      return canvas.toDataURL().split(',')[1]!
    })
    const worker = page.waitForEvent('worker')
    await input.setInputFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: Buffer.from(image, 'base64'),
    })
    await worker
    await expect
      .poll(() => page.locator('output').textContent())
      .toBe('2 visible pixels · 50.0% black · 50.0% white')
    expect(await status.textContent()).toBe('sample.png')
  } finally {
    await browser.close()
    await server.close()
  }
}, 20000)
