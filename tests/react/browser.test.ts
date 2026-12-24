import { resolve } from 'node:path'
import { chromium } from 'playwright'
import threadly from '@threadlyjs/unplugin/vite'
import { createServer } from 'vite'
import { expect, test } from 'vitest'

test.each(['shared', 'message'])(
  'React %s state updates in workers and cleans up on Strict Mode unmount',
  async (mode) => {
    const isolated = mode === 'shared'
    const server = await createServer({
      root: resolve('tests/react/fixture'),
      configFile: false,
      plugins: [isolated ? threadly({ crossOriginIsolation: true }) : threadly()],
      logLevel: 'silent',
      server: {
        host: '127.0.0.1',
        port: 0,
        headers: {
          'X-Test-Header': 'preserved',
        },
      },
    })
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      await server.listen()
      const page = await browser.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const read = (id: string) =>
        page.evaluate((id) => document.getElementById(id)?.textContent, id)
      const click = (name: string) => page.getByRole('button', { name }).click()
      const check = (id: string, value: string) =>
        expect.poll(async () => errors[0] ?? (await read(id)), { timeout: 8000 }).toBe(value)

      const url = server.resolvedUrls!.local[0]!
      const response = await page.goto(isolated ? url : url + '?messages')
      expect(response?.headers()['x-test-header']).toBe('preserved')
      expect(response?.headers()['cross-origin-opener-policy']).toBe(
        isolated ? 'same-origin' : undefined,
      )
      expect(response?.headers()['cross-origin-embedder-policy']).toBe(
        isolated ? 'require-corp' : undefined,
      )
      expect(await page.evaluate(() => crossOriginIsolated)).toBe(isolated)
      await check('search', 'FIRST/false')
      if (isolated) {
        await check('graph', '1')
        await click('Append')
        await check('graph', '1,2')
      }
      await click('Slow')
      await check('shared', '1/false/true')
      await check('search', 'FIRST/true')
      await click('Latest')
      await check('aborted', 'true')
      await check('search', 'LATEST/false')

      await click('Run')
      await check('task', '42/false/undefined')
      await check('shared', '100/true/true')
      await click('Fail')
      await check('task', '42/false/Error: Invalid input')
      await click('Submit')
      await check('reducer', '3/1,Invalid action,3')
      await check('accepted', '3')
      expect(page.workers().length).toBeGreaterThan(0)

      await click('Slow')
      await check('shared', '1/true/true')
      await page.evaluate(() => document.dispatchEvent(new Event('unmount')))
      await expect.poll(() => page.workers().length).toBe(0)
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await server.close()
    }
  },
  30000,
)
