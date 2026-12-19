import { chromium } from 'playwright'
import { expect, test } from 'vitest'

test('module workers exchange transferred data without isolation', async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    await page.route('http://localhost/**', (route) => {
      const path = new URL(route.request().url()).pathname
      switch (path) {
        case '/':
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><title>Transport</title><script type="module">import * as runtime from "/browser.mjs"; window.runtime = runtime</script>',
          })
        case '/browser.mjs':
          return route.fulfill({
            contentType: 'text/javascript',
            path: 'packages/runtime/dist/browser.mjs',
          })
        case '/worker.mjs':
          return route.fulfill({
            contentType: 'text/javascript',
            body: `
          import {parentTransport} from './browser.mjs'
          const port=parentTransport()
          port.listen(bytes=>port.post(bytes,[bytes.buffer]),error=>{throw error})
        `,
          })
        default:
          return route.fulfill({ status: 404 })
      }
    })
    await page.goto('http://localhost/')
    const result = await page.evaluate(async () => {
      const { createTransport, capabilities } = (
        window as typeof window & { runtime: typeof import('@threadlyjs/runtime') }
      ).runtime
      const port = createTransport(new URL('/worker.mjs', location.href))
      const bytes = Uint8Array.of(7, 11)
      const reply = new Promise<unknown>((resolve, reject) => port.listen(resolve, reject))
      port.post(bytes, [bytes.buffer])
      const value = (await reply) as Uint8Array
      await port.terminate()
      await port.terminate()
      const broken = createTransport(new URL('/missing.mjs', location.href))
      const failed = await new Promise<boolean>((resolve) =>
        broken.listen(
          () => resolve(false),
          () => resolve(true),
        ),
      )
      await broken.terminate()
      return { data: [...value], detached: bytes.byteLength === 0, failed, caps: capabilities() }
    })
    expect(result).toMatchObject({
      data: [7, 11],
      detached: true,
      failed: true,
      caps: { blocking: false, moduleWorkers: true, sharedMemory: false },
    })
  } finally {
    await browser.close()
  }
}, 15000)
