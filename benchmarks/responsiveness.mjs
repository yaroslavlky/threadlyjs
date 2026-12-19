import { mkdtemp, rm } from 'node:fs/promises'
import { availableParallelism, cpus, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright'
import { build, preview } from 'vite'

const samples = Number(process.env.THREADLY_BENCH_SAMPLES ?? 20)
if (!Number.isSafeInteger(samples) || samples < 1)
  throw new RangeError('Expected a positive sample count')

const outDir = await mkdtemp(join(tmpdir(), 'threadly-order-filter-'))
const config = { root: resolve('examples/responsiveness'), logLevel: 'silent', build: { outDir } }
try {
  await build(config)
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
  try {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const browser = await chromium.launch(
      executablePath ? { executablePath } : { channel: 'chrome' },
    )
    try {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(server.resolvedUrls.local[0])
      const status = page.locator('[role=status]')
      const modes = ['main', 'native', 'threadly']
      const results = Object.fromEntries(modes.map((mode) => [mode, []]))
      for (let trial = 0; trial <= samples; trial++) {
        // Rotate the order so one mode does not always run after the same mode.
        for (let offset = 0; offset < modes.length; offset++) {
          const mode = modes[(trial + offset) % modes.length]
          await page.locator('#' + mode).click()
          await status.filter({ hasNotText: 'Filtering…' }).waitFor()
          const raw = await page.locator('#report').getAttribute('data-measurement')
          const result = raw && JSON.parse(raw)
          if (result?.matches !== 3700 || errors.length)
            throw new Error(mode + ': ' + (errors[0] ?? (await status.textContent())))
          if (trial > 0) results[mode].push(result)
        }
      }

      console.log(
        JSON.stringify(
          {
            node: process.version,
            browser: browser.version(),
            platform: process.platform,
            arch: process.arch,
            osRelease: release(),
            cpuModel: cpus()[0]?.model,
            availableParallelism: availableParallelism(),
            crossOriginIsolated: await page.evaluate(() => globalThis.crossOriginIsolated),
            results,
          },
          null,
          2,
        ),
      )
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
} finally {
  await rm(outDir, { recursive: true, force: true })
}
