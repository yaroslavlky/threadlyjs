import process from 'node:process'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { expect, test } from 'vitest'

test('the published docs support both languages, worker demos and accessible diagrams', async () => {
  const root = resolve('apps/docs')
  const outDir = await mkdtemp(resolve('tests/.architecture-'))
  const base = '/threadlyjs/'
  try {
    execFileSync(process.execPath, ['build.mjs', 'build', outDir], {
      cwd: root,
      env: { ...process.env, DOCS_URL: 'https://example.test' + base },
    })
    const server = await preview({
      root,
      base,
      configFile: false,
      logLevel: 'silent',
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0 },
    })
    try {
      const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      const browser = await chromium.launch(
        executablePath ? { executablePath } : { channel: 'chrome' },
      )
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error') errors.push(message.location().url + ' ' + message.text())
        })
        page.setDefaultTimeout(10000)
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
        for (const locale of ['', 'ru/']) {
          const home = server.resolvedUrls.local[0] + locale
          await page.goto(home + 'concepts/threads/')
          await page.waitForURL(home + 'api/thread/')
          await page.goto(home)
          expect(await page.locator('html').getAttribute('lang')).toBe(locale ? 'ru' : 'en')
          const playground = page.locator('.hero a', { hasText: 'Playground' })
          expect(await playground.getAttribute('href')).toBe(
            'https://yaroslavlky.github.io/threadlyjs-playground/',
          )
          const slider = page.locator('#brightness:enabled')
          const canvas = page.locator('#demo canvas')
          await slider.waitFor()
          const pixel = () =>
            canvas.evaluate((image) =>
              image.getContext('2d').getImageData(0, 0, 1, 1).data.slice(0, 4).join(','),
            )
          const original = await pixel()
          await slider.press('Home')
          await page.waitForFunction(
            () => globalThis.document.querySelector('#demo output').value === '25%',
          )
          expect(await pixel()).not.toBe(original)
          await page.locator('#demo .controls button').click()
          await page.waitForFunction(
            () => globalThis.document.querySelector('#demo output').value === '100%',
          )
          expect(await pixel()).toBe(original)
          expect(await page.locator('#demo pre.shiki code .line').count()).toBeGreaterThan(1)
          const concepts = locale + 'getting-started/concepts/'
          expect(await page.locator(`a[href$="/${concepts}"]`).count()).toBe(1)
          const response = await page.goto(server.resolvedUrls.local[0] + concepts)
          expect(response?.ok()).toBe(true)

          await page.locator('#find').click()
          await page.getByRole('searchbox').fill('transferResult')
          const match = page.locator(`#results a[href$="/${locale}api/transfer-result/"]`)
          await match.waitFor({ state: 'visible' })
          await page.getByRole('searchbox').press('Enter')
          await page.waitForURL(home + 'api/transfer-result/')
          const menu = page.locator('#toggle')
          await menu.click()
          const active = page.locator('#navigation [aria-current]')
          expect(
            await active.evaluate(
              (link) => link.getBoundingClientRect().bottom < globalThis.innerHeight,
            ),
          ).toBe(true)
          await active.press('Escape')
          expect(
            await menu.evaluate((button) => button === button.ownerDocument.activeElement),
          ).toBe(true)
        }
        for (const path of pages) {
          const response = await page.goto(server.resolvedUrls.local[0] + path)
          expect(response?.ok()).toBe(true)
          const html = await response.text()
          const count = (html.match(/<pre data-mermaid=/g) ?? []).length
          expect(count).toBeGreaterThan(0)
          const diagrams = page.locator('.mermaid-diagram svg')
          await diagrams.nth(count - 1).waitFor()
          const zoom = page.locator('.diagram-frame button').first()
          await zoom.click()
          expect(await page.locator('.mermaid-diagram.enlarged').count()).toBe(1)
          await zoom.click()
          expect(await diagrams.locator('title').count()).toBe(count)
          expect(await diagrams.locator('desc').count()).toBe(count)
          expect(
            await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(390)
        }
        expect(errors).toEqual([])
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
