import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'astro'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { expect, test } from 'vitest'

test('the published architecture pages render accessible Mermaid diagrams in both languages', async () => {
  const root = resolve('apps/docs')
  const outDir = await mkdtemp(resolve('tests/.architecture-'))
  const base = '/threadlyjs/'
  try {
    await build({ root, base, outDir, logLevel: 'silent' })
    const server = await preview({
      root,
      base,
      configFile: false,
      logLevel: 'silent',
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0 },
    })
    try {
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
        const paths = [
          'overview',
          'runtime',
          'memory-model',
          'state-and-coordination',
          'compiler-pipeline',
        ]
        const pages = ['', 'ru/'].flatMap((locale) =>
          paths.map((path) => locale + 'architecture/' + path + '/'),
        )
        for (const path of pages) {
          const response = await page.goto(server.resolvedUrls.local[0] + path)
          expect(response?.ok()).toBe(true)
          const html = await response.text()
          const count = (html.match(/<pre data-mermaid=/g) ?? []).length
          expect(count).toBeGreaterThan(0)
          const diagrams = page.locator('.mermaid-diagram svg')
          await diagrams.nth(count - 1).waitFor()
          expect(await diagrams.locator('title').count()).toBe(count)
          expect(await diagrams.locator('desc').count()).toBe(count)
          expect(
            await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(390)
        }
      } finally {
        await browser.close()
      }
    } finally {
      await server.close()
    }
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
}, 45000)
