import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test('built Vite example runs under a project base and CSP with and without isolation', async () => {
  const root = resolve('examples/vite')
  const outDir = await mkdtemp(join(tmpdir(), 'threadly-vite-'))
  const config = { root, base: '/threadly/', logLevel: 'silent' as const, build: { outDir } }
  const browser = await chromium.launch({ channel: 'chrome' })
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
}, 30000)
