import { chromium } from 'playwright'
import { expect, test } from 'vitest'

test('isolated Chromium workers restore fixed layouts, await mutexes and notify watchers', async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    const headers = {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'",
    }
    await page.route('http://localhost/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') {
        return route.fulfill({ contentType: 'text/html', headers, body: '<!doctype html>' })
      }
      if (path === '/memory.mjs') {
        return route.fulfill({
          contentType: 'text/javascript',
          headers,
          path: 'packages/memory/dist/index.mjs',
        })
      }
      if (path === '/check.mjs') {
        return route.fulfill({
          contentType: 'text/javascript',
          headers,
          body: `
            import { describeFixed, describeMutex, fixed, mutex, watch } from './memory.mjs'
            export async function check() {
              const record = fixed({ done: 'bool', text: { kind: 'utf8', bytes: 16 },
                items: { kind: 'array', length: 2, element: { count: 'i64', weight: 'f64' } } })
              const lock = mutex()
              const release = await lock.lock()
              const worker = new Worker('/worker.mjs', { type: 'module' })
              let timer
              let stop
              try {
                const seen = new Promise((resolve) => {
                  stop = watch(record, (version) => {
                    if (record.done) resolve(version)
                  })
                })
                const finished = new Promise((resolve, reject) => {
                  worker.addEventListener('error', (event) => reject(event.error ?? new Error(event.message)))
                  worker.addEventListener('message', ({ data }) => {
                    if (data === 'pending') release()
                    else resolve(data)
                  })
                  worker.postMessage({ record: describeFixed(record), lock: describeMutex(lock) })
                })
                const timeout = new Promise((_, reject) => {
                  timer = setTimeout(() => reject(new Error('Memory worker timed out')), 3000)
                })
                const [status, version] = await Promise.race([Promise.all([finished, seen]), timeout])
                const item = record.items.get(1)
                return { status, version, isolation: crossOriginIsolated, text: record.text,
                  count: item.count.toString(), signedZero: Object.is(item.weight, -0) }
              } finally {
                release()
                stop?.()
                clearTimeout(timer)
                worker.terminate()
              }
            }
          `,
        })
      }
      if (path === '/worker.mjs') {
        return route.fulfill({
          contentType: 'text/javascript',
          headers,
          body: `
            import { restoreFixed, restoreMutex } from './memory.mjs'
            addEventListener('message', async ({ data }) => {
              const record = restoreFixed(data.record)
              const waiting = restoreMutex(data.lock).lock()
              postMessage('pending')
              const release = await waiting
              try {
                record.items.get(1).weight = -0
                record.items.get(1).count = 13n
                record.text = 'Готово'
                record.done = true
              } finally {
                release()
              }
              postMessage('done')
            })
          `,
        })
      }
      return route.fulfill({ status: 404 })
    })
    await page.goto('http://localhost/')
    const result = await page.evaluate('import("/check.mjs").then(({ check }) => check())')
    expect(result).toMatchObject({
      status: 'done',
      isolation: true,
      version: expect.any(Number),
      text: 'Готово',
      count: '13',
      signedZero: true,
    })
  } finally {
    await browser.close()
  }
}, 15_000)
