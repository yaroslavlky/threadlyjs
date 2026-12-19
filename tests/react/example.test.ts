import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { build, preview } from 'vite'
import { expect, test } from 'vitest'

test('the production React example filters and independently scans a million orders', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'threadly-react-'))
  const config = { root: resolve('examples/react'), logLevel: 'silent' as const, build: { outDir } }
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    await build(config)
    const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
    try {
      const page = await browser.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(server.resolvedUrls!.local[0]!)
      expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
      const status = () => errors[0] ?? page.locator('[role=status]').textContent()
      await expect.poll(status).toBe('1,000,000 matching orders')
      await page.getByRole('button').click()
      await page.getByRole('textbox').fill('777')
      await expect.poll(status).toBe('3,700 matching orders')
      await expect.poll(() => page.locator('output').textContent()).toBe('3,700')
      await expect.poll(() => page.locator('progress').getAttribute('value')).toBe('100')
      expect(errors).toEqual([])
    } finally {
      await server.close()
    }
  } finally {
    await browser.close()
    await rm(outDir, { recursive: true, force: true })
  }
}, 30000)
