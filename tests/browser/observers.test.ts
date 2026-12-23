import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { build, preview } from 'vite'
import { test, expect } from 'vitest'
import threadly from '@threadlyjs/unplugin/vite'

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'bounded subscriptions in a task, actor and session in %s',
  async (engine) => {
    const outDir = await mkdtemp(join(tmpdir(), 'threadly-observers-'))
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const options = engine === 'chrome' ? chrome : {}
    const config = {
      configFile: false as const,
      plugins: [threadly({ crossOriginIsolation: true, dom: { events: true, allowWrites: true } })],
      logLevel: 'silent' as const,
      build: { outDir, rollupOptions: { input: 'tests/browser/observers.html' } },
      preview: { host: '127.0.0.1', port: 0 },
    }

    try {
      await build(config)
      const server = await preview(config)
      try {
        const browser = await { chrome: chromium, firefox, webkit }[engine].launch(options)
        try {
          const page = await browser.newPage()
          const errors: string[] = []
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto(server.resolvedUrls!.local[0] + 'tests/browser/observers.html')
          const output = page.locator('output')
          await output.waitFor({ state: 'visible', timeout: 12000 }).catch((error) => {
            throw new Error(errors.join('\n') || String(error))
          })
          expect(JSON.parse((await output.textContent())!)).toEqual({
            task: [[true, true, 'Current text'], [true, true], [true, true], true],
            dedicated: [true, true, 'data-session'],
            blocked: true,
            before: 1,
            after: 1,
            title: '',
          })
          expect(errors).toEqual([])
        } finally {
          await browser.close()
        }
      } finally {
        await server.close()
      }
    } finally {
      await rm(outDir, { force: true, recursive: true })
    }
  },
  30000,
)
