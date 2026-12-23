import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { build } from 'esbuild'
import { chromium, firefox, webkit } from 'playwright'
import { expect, test } from 'vitest'

const resolve = createRequire(import.meta.url).resolve

async function fixture() {
  const buildResult = await build({
    stdin: {
      contents: "export { browserWorker } from '@threadlyjs/browser'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'threadly',
  })

  const files = new Map([
    ['/page/', '<!doctype html><title>Page</title><script src="/host.js"></script>'],
    ['/host.js', buildResult.outputFiles[0]!.text],
    ['/worker/classic.js', readFileSync(resolve('@threadlyjs/browser/classic.js'), 'utf8')],
    [
      '/worker/classic-runtime.js',
      readFileSync(resolve('@threadlyjs/browser/classic-runtime.js'), 'utf8'),
    ],
    [
      '/page/root.js',
      `
      if (window !== this || window !== self || document.defaultView !== window) throw Error('Wrong receiver')
      if (location.href !== document.URL || !navigator.language) throw Error('Wrong environment')
      if (typeof prior !== 'undefined') throw Error('Stale globals')
      var container = document.createElement('div')
      container.innerHTML = '<b>local</b>'
      if (container.firstChild.textContent !== 'local') throw Error('Missing local DOM')
      var prior = 'classic'
      window.fbq = function () {}
      var log = [document.currentScript.src]
      var child = document.createElement('script')
      child.src = './child.js'
      const base = document.createElement('base')
      base.href = '/changed/'
      document.head.appendChild(base)
      if (!child.src.endsWith('/changed/child.js')) throw Error('Stale page base')
      base.remove()
      child.onload = () => log.push('loaded')
      document.currentScript.parentNode.insertBefore(child, document.currentScript)
      var denied = document.createElement('script')
      denied.src = '/unapproved.js'
      denied.addEventListener('error', () => log.push('denied'))
      document.head.appendChild(denied)
      log.push('root')
    `,
    ],
    [
      '/page/child.js',
      `
      if (document.currentScript !== child) throw Error('Wrong script')
      fbq.callMethod = () => log.push('child')
      fbq.callMethod()
      const nested = document.createElement('script')
      nested.setAttribute('src', 'nested.js')
      document.head.appendChild(nested)
    `,
    ],
    ['/page/nested.js', "log.push('nested')"],
    [
      '/module.js',
      `
      if (this !== undefined || document.currentScript !== null) throw Error('Wrong module scope')
      if (window.prior !== 'classic' || !fbq.callMethod) throw Error('Missing global')
      await Promise.resolve()
      log.push('module')
      window.gtag = function (value) {
        if (this !== window) throw Error('Wrong callback receiver')
        document.title = [...log, value].join(' ')
      }
    `,
    ],
    ['/broken.js', "throw Error('Failed classic bootstrap')"],
  ])
  const requests: string[] = []
  const server = createServer((request, response) => {
    const path = request.url!
    requests.push(path)
    response.writeHead(files.has(path) ? 200 : 404, {
      'Content-Type': path === '/page/' ? 'text/html' : 'text/javascript',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Security-Policy': "default-src 'self'; worker-src 'self'",
    })
    response.end(files.get(path))
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  return { server, requests, url }
}

test.each(['chrome', 'firefox', 'webkit'] as const)(
  'classic and module scripts share an isolated session under CSP in %s',
  async (engine) => {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const chrome = executablePath ? { executablePath } : { channel: 'chrome' }
    const browser = await { chrome: chromium, firefox, webkit }[engine].launch(
      engine === 'chrome' ? chrome : {},
    )
    const { server, requests, url } = await fixture()
    try {
      const page = await browser.newPage()
      await page.goto(url + '/page/')
      const results = await page.evaluate(async () => {
        const { browserWorker } = (
          window as unknown as { threadly: typeof import('@threadlyjs/browser') }
        ).threadly
        const url = (path: string) => new URL(path, location.href)
        const entry = url('/worker/classic.js')
        const titles = []
        for (const source of [entry, () => new Worker(entry)]) {
          const session = browserWorker(source, {
            type: 'classic',
            scripts: [url('root.js'), { src: url('/module.js'), type: 'module' }],
            dependencies: [url('child.js'), url('nested.js')],
            forward: ['gtag'],
            allowWrites: true,
          })
          try {
            Reflect.get(window, 'gtag')('forwarded')
            await session.flush()
            titles.push(document.title)
          } finally {
            await session.dispose()
          }
        }
        const early = browserWorker(entry, {
          type: 'classic',
          scripts: [url('/never.js')],
          forward: ['gtag'],
        })
        await early.dispose()
        const closed = await early.ready.then(
          () => false,
          (error) => error.code === 'WORKER_CLOSED',
        )

        const mismatch = browserWorker(() => new Worker(entry, { type: 'module' }), {
          type: 'classic',
        })
        const rejected = await mismatch.ready.then(
          () => false,
          () => true,
        )
        await mismatch.dispose()

        const broken = browserWorker(entry, {
          type: 'classic',
          scripts: [url('/broken.js')],
          forward: ['gtag'],
        })
        const failed = await broken.ready.then(
          () => false,
          () => true,
        )
        await broken.dispose()
        return {
          titles,
          failed,
          closed,
          rejected,
          restored: !('gtag' in window),
          scripts: document.scripts.length,
        }
      })
      const title = url + '/page/root.js root child loaded denied nested module forwarded'
      expect(results).toEqual({
        titles: [title, title],
        failed: true,
        closed: true,
        rejected: true,
        restored: true,
        scripts: 1,
      })
      expect(requests).not.toContain('/unapproved.js')
      expect(requests).not.toContain('/never.js')
    } finally {
      server.close()
      await browser.close()
    }
  },
  30000,
)
