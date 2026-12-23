/* global window, document, location, URL */
import process from 'node:process'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium, firefox, webkit } from 'playwright'

const resolve = createRequire(import.meta.url).resolve
const sources = {
  meta: [
    '802349c6c375897a99aa6bdf2b32497c819b5bf9bd63c593bf2c4e4eca54a024',
    'window.fbq = function () { fbq.queue.push(arguments) }; fbq.queue = []; fbq.loaded = true; window._fbq = fbq',
    "if(typeof fbq.callMethod === 'function') document.title = 'pass'",
  ],
  matomo: [
    '1762dd6a64fcd59421610b68625258f9224a1f278159c4d99282adb631470465',
    "window._paq = [['disableCookies'],['setSiteId','1'],['setTrackerUrl','/collect']]",
    "if(Matomo.getAsyncTracker().getSiteId() == 1) document.title = 'pass'",
  ],
  jquery: [
    'fc9a93dd241f6b045cbff0481cf4e1901becd0e12fb45166a8f17f95823f0b1a',
    '',
    "if(jQuery('<div><b>local</b></div>').find('b').text() === 'local') document.title = 'pass'",
  ],
  'clarity-js': [
    'dcd7f04d1469a46d76a4f06307ff4ed2eff57ae8afffa3b119bb7c95694c686d',
    '',
    `engine.start({ projectId: 'offline', track: false, delay: 100, upload(payload) {
      if (JSON.parse(payload).a.some(row => row.includes('threadly-synthetic'))) document.title = 'pass'
    } })
    engine.event('threadly-synthetic')
    engine.stop()`,
  ],
  uet: [
    '667f83c598c500fc780ddb7882feaf6b4b2c5f0e78ec4e7297fe877f450e54c9',
    '',
    "const tracker = new UET({ti:'0', q:[]}); if (typeof tracker.push === 'function') document.title = 'pass'",
  ],
}

if (!process.argv[2]) throw Error('Expected the directory of pinned vendor snapshots')
const files = new Map()
const host = await build({
  stdin: {
    contents: "export {browserWorker} from '@threadlyjs/browser'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'iife',
  globalName: 'threadly',
  write: false,
})
files.set('/host.js', host.outputFiles[0].contents)
for (const name of ['classic.js', 'classic-runtime.js']) {
  files.set('/' + name, readFileSync(resolve('@threadlyjs/browser/' + name)))
}
for (const [name, [hash, setup, probe]] of Object.entries(sources)) {
  const data = readFileSync(join(process.argv[2], name))
  if (createHash('sha256').update(data).digest('hex') !== hash) {
    throw Error('Snapshot mismatch: ' + name)
  }
  files.set('/' + name + '-setup.js', setup)
  // The npm entry is CommonJS. Give it the same module scope in both controls.
  files.set(
    '/' + name + '.js',
    name === 'clarity-js'
      ? `window.engine=(function(exports){\n${data}\nreturn exports.clarity\n})({})`
      : data,
  )
  files.set('/' + name + '-probe.js', probe)
}
files.set(
  '/',
  '<!doctype html><title>pending</title><body>Offline test<script src="/host.js"></script></body>',
)
const server = createServer((request, response) => {
  const path = request.url
  response.writeHead(files.has(path) ? 200 : 404, {
    'Content-Type': path === '/' ? 'text/html' : 'text/javascript',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Content-Security-Policy':
      "default-src 'self'; worker-src 'self'; frame-src 'none'; form-action 'none'; object-src 'none'",
  })
  response.end(files.get(path))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = 'http://127.0.0.1:' + server.address().port
async function check(browser, name, mode) {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  try {
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.goto(origin)
    const paths = ['-setup.js', '.js', '-probe.js'].map((end) => '/' + name + end)
    if (mode === 'native') {
      await page.evaluate(async (scripts) => {
        for (const path of scripts) {
          await new Promise((resolve, reject) => {
            const tag = document.createElement('script')
            tag.onload = resolve
            tag.onerror = () => reject(Error('Failed to load ' + path))
            tag.src = path
            document.head.appendChild(tag)
          })
        }
      }, paths)
    } else {
      await page.evaluate(async (paths) => {
        const session = window.threadly.browserWorker(new URL('/classic.js', location.href), {
          scripts: paths.map((path) => new URL(path, location.href)),
          type: 'classic',
          allowWrites: true,
          storage: true,
          cookies: true,
          events: true,
        })
        window.session = session
        await session.ready
      }, paths)
    }
    await page.waitForFunction(() => document.title === 'pass', undefined, {
      timeout: 2500,
    })
    if (errors.length) throw Error(errors[0])
    console.log(browser.browserType().name(), name, mode, 'PASS')
  } catch (error) {
    console.error(
      browser.browserType().name(),
      name,
      mode,
      'FAIL',
      errors[0] ?? error.message.slice(0, 320),
    )
    process.exitCode = 1
  } finally {
    await page.evaluate(() => window.session?.dispose()).finally(() => page.close())
  }
}

try {
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
    try {
      for (const name of Object.keys(sources)) {
        await check(browser, name, 'native')
        await check(browser, name, 'threadly')
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
