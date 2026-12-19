import { execFileSync } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compile, ThreadlyCompileError } from '@threadlyjs/compiler'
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
  (lang) => {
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
      expect(run('--import', '@threadlyjs/compiler/register', 'orders.threadly.ts')).toBe('3700')

      writeExamples('getting-started/registered-workers')
      expect(run('main.mjs')).toBe('8')

      writeExamples('api/pool')
      expect(run('pool.mts')).toBe('8 0')

      writeExamples('guide/cancellation')
      expect(run('main.mjs')).toBe('Superseded')

      writeExamples('guide/captures')
      expect(run('--import', '@threadlyjs/compiler/register', 'supported.threadly.ts')).toBe('true')
      const filename = join(root, 'unsupported.threadly.ts')
      const source = readFileSync(filename, 'utf8')
      expect(() => compile(source, filename, './worker.mjs')).toThrow(ThreadlyCompileError)
      expect(() => compile(source, filename, './worker.mjs')).toThrow('Cannot capture "limit"')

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
