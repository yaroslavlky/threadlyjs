import { chromium } from 'playwright'

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
try {
  const page = await browser.newPage()
  const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Content-Security-Policy': "default-src 'self'; worker-src 'self'",
  }
  await page.route('http://localhost/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (
      !/^(?:benchmarks\/(?:browser|runtime)\/[\w-]+\.(?:html|mjs)|packages\/(?:scheduler\/dist\/index|runtime\/dist\/browser)\.mjs)$/.test(
        path,
      )
    )
      return route.fulfill({ status: 404 })
    return route.fulfill({
      path,
      headers,
      contentType: path.endsWith('.html') ? 'text/html' : 'text/javascript',
    })
  })
  const failed = Promise.withResolvers()
  page.on('pageerror', failed.reject)
  await page.goto('http://localhost/benchmarks/browser/index.html', { waitUntil: 'commit' })
  await Promise.race([
    page.waitForFunction(() => window.benchmarkResults, null, { timeout: 120000 }),
    failed.promise,
  ])
  console.log(
    JSON.stringify(
      {
        browserVersion: browser.version(),
        ...(await page.evaluate(() => window.benchmarkResults)),
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
