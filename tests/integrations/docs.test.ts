import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { compile, ThreadlyCompileError } from '@threadlyjs/compiler'
import { build } from 'vite'
import { expect, test } from 'vitest'

const docs = resolve('apps/docs/src/content/docs')

test('each English page has a Russian counterpart at the same path', () => {
  const english = globSync('**/*.md', { cwd: docs, exclude: ['ru/**'] })
  const russian = globSync('**/*.md', { cwd: join(docs, 'ru') })
  expect(english).toContain('index.md')
  expect(russian.sort()).toEqual(english.sort())
})

test.each(['en', 'ru'])(
  'the %s tutorials run and reproduce compiler errors',
  async (lang) => {
    const content = lang === 'ru' ? join(docs, 'ru') : docs
    const root = mkdtempSync(resolve('tests/.docs-'))

    function writeExamples(page: string) {
      const source = readFileSync(join(content, page + '.md'), 'utf8')
      for (const [, filename, code] of source.matchAll(
        /```(?:ts|js) title="([\w.-]+)"\n([\s\S]*?)\n```/g,
      )) {
        writeFileSync(join(root, filename!), code!)
      }
    }

    function run(...args: string[]) {
      return execFileSync(process.execPath, args, {
        cwd: root,
        encoding: 'utf8',
        timeout: 10000,
      }).trim()
    }

    try {
      writeExamples('getting-started/quick-start')
      mkdirSync(join(root, 'src'))
      const task = join(root, 'src/main.ts')
      copyFileSync(join(root, 'main.ts'), task)
      writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>')
      await build({ root, logLevel: 'silent', build: { outDir: 'browser' } })
      expect(globSync('browser/assets/*.js', { cwd: root })).toHaveLength(2)

      run('build.mjs')
      expect(run('dist/main.mjs')).toBe('3700')

      writeExamples('api/thread')
      copyFileSync(join(root, 'task.ts'), task)
      run('build.mjs')
      expect(run('dist/main.mjs')).toBe('9\n9\n9\n0')

      copyFileSync(join(root, 'main.ts'), join(root, 'orders.threadly.ts'))
      expect(run('--import', '@threadlyjs/compiler/register', 'orders.threadly.ts')).toBe('3700')
      run(resolve('packages/compiler/dist/cli.mjs'), 'orders.threadly.ts')
      expect(run('--enable-source-maps', 'orders.threadly.ts.threadly-host.mjs')).toBe('3700')

      writeExamples('getting-started/registered-workers')
      expect(run('main.mjs')).toBe('8')

      writeExamples('api/pool')
      expect(run('pool.mts')).toBe('8 0')

      writeExamples('getting-started/concepts')
      expect(run('--import', '@threadlyjs/compiler/register', 'count.threadly.ts')).toBe('3700')
      writeExamples('api/register')
      writeExamples('api/entry')
      expect(run('entry.mts')).toBe('8')
      writeExamples('api/transfer-result')
      expect(run('pixels.mts')).toBe('10 245')

      writeExamples('guide/cancellation')
      expect(run('main.mjs')).toBe('Superseded')

      writeExamples('guide/captures')
      copyFileSync(join(root, 'supported.ts'), task)
      run('build.mjs')
      expect(run('dist/main.mjs')).toBe('true\nfalse')
      const filename = join(root, 'unsupported.ts')
      const source = readFileSync(filename, 'utf8')
      expect(() => compile(source, filename, './worker.mjs')).toThrow(ThreadlyCompileError)
      expect(() => compile(source, filename, './worker.mjs')).toThrow(
        /Cannot capture "limit".*Dependency chain: thread -> limit/,
      )

      writeExamples('api/shared-json')
      expect(run('shared-json.mts')).toBe("[ 'Alex' ]")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  45000,
)

test('the browser tutorial computes the same result in all three modes without isolation', () => {
  const output = execFileSync(process.execPath, ['benchmarks/responsiveness.mjs'], {
    env: { ...process.env, THREADLY_BENCH_SAMPLES: '1' },
    encoding: 'utf8',
    timeout: 20000,
  })
  const { crossOriginIsolated, results } = JSON.parse(output)
  expect(crossOriginIsolated).toBe(false)
  expect(results).toMatchObject({
    main: [{ matches: 3700 }],
    native: [{ matches: 3700 }],
    threadly: [{ matches: 3700 }],
  })
}, 25000)

test.each(['api', 'ru/api'])('%s starts with usage and ends with a reference', (section) => {
  const dir = join(docs, section)
  const pages = globSync('*.md', { cwd: dir })
  expect(pages).toContain('transfer-result.md')
  for (const page of pages) {
    const source = readFileSync(join(dir, page), 'utf8')
    const first = source.match(/```(?:tsx?|js).*?\n([\s\S]*?)\n```/)
    expect(first?.[1], page).toContain('import ')
    const table = source.indexOf('\n| ')
    expect(table, page).toBeGreaterThan(first!.index!)
    expect(source.lastIndexOf('\n```ts'), page).toBeGreaterThan(table)
  }
})
