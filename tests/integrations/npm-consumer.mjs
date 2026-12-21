import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright'

// Use the same consumer for the archives about to ship and for the published quick start.
const directory = process.argv[2]
const packages = directory
  ? readdirSync(directory)
      .filter((file) => file.endsWith('.tgz'))
      .map((file) => resolve(directory, file))
  : ['@threadlyjs/core', '@threadlyjs/unplugin']
if (directory) assert.equal(packages.length, 8)

// Exercise the installed browser archive without relying on workspace aliases or source files.
async function checkBrowserPackage(root, page, { build, preview }, example) {
  const project = mkdtempSync(join(root, `${example}-`))

  for (const file of readdirSync(join('examples', example))) {
    if (/\.(ts|html)$/.test(file)) {
      copyFileSync(join('examples', example, file), join(project, file))
    }
  }

  const config = { root: project, logLevel: 'error' }
  await build(config)
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })

  try {
    await page.goto(server.resolvedUrls.local[0])

    if (example === 'dom') {
      await page.waitForFunction(() => globalThis.document.title.startsWith('Viewport '))
      await page.setViewportSize({ width: 900, height: 600 })
      await page.getByRole('button').click()
      await page.waitForFunction(() => globalThis.document.title === 'Viewport 900 × 600')

      assert.equal(await page.locator('output > span.dimensions').textContent(), '900 × 600')
      return
    }

    await page
      .locator('output')
      .filter({ hasText: 'Threadly browser bridge / P' })
      .waitFor({ timeout: 15000 })

    assert.equal(await page.locator('#status').textContent(), 'Updated by a worker')
  } finally {
    await server.close()
  }
}

const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'))
const tutorial = readFileSync('apps/docs/src/content/docs/getting-started/quick-start.md', 'utf8')
const root = mkdtempSync(join(tmpdir(), 'threadly-npm-'))
try {
  writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  execFileSync(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      ...packages,
      'vite@' + devDependencies.vite,
      'esbuild@' + devDependencies.esbuild,
    ],
    { cwd: root, stdio: 'inherit', timeout: 120000 },
  )

  mkdirSync(join(root, 'src'))
  for (const [, file, code] of tutorial.matchAll(
    /```(?:ts|js) title="([\w.-]+)"\n([\s\S]*?)\n```/g,
  )) {
    writeFileSync(join(root, file === 'main.ts' ? 'src/main.ts' : file), code)
  }
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>')
  execFileSync(process.execPath, ['build.mjs'], { cwd: root, timeout: 30000 })
  const result = execFileSync(process.execPath, ['dist/main.mjs'], { cwd: root, timeout: 15000 })
  assert.equal(result.toString().trim(), '3700')

  const { build, preview } = createRequire(join(root, 'package.json'))('vite')
  const config = { root, logLevel: 'error', build: { outDir: 'browser' } }
  await build(config)
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
  try {
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      const page = await browser.newPage()
      const count = page.waitForEvent('console', {
        predicate: (event) => event.text() === '3700',
        timeout: 15000,
      })
      await Promise.all([count, page.goto(server.resolvedUrls.local[0])])

      if (directory) {
        await checkBrowserPackage(root, page, { build, preview }, 'browser')
        await checkBrowserPackage(root, page, { build, preview }, 'dom')
      }
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
