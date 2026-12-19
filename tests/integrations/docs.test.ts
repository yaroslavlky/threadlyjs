import { execFileSync } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'

const docs = resolve('apps/docs/src/content/docs')

test('each English page has a Russian counterpart at the same path', () => {
  const english = globSync('**/*.md', { cwd: docs, exclude: ['ru/**'] })
  const russian = globSync('**/*.md', { cwd: join(docs, 'ru') })
  expect(english).toContain('index.md')
  expect(russian.sort()).toEqual(english.sort())
})

test.each(['en', 'ru'])(
  'the %s getting started examples run in Node workers',
  (lang) => {
    const content = lang === 'ru' ? join(docs, 'ru') : docs
    const root = mkdtempSync(resolve('tests/.docs-'))

    function snippets(page: string) {
      const source = readFileSync(join(content, page + '.md'), 'utf8')
      return Array.from(source.matchAll(/```(?:ts|js)\n([\s\S]*?)\n```/g), (match) => match[1]!)
    }

    function run(...args: string[]) {
      return execFileSync(process.execPath, args, {
        cwd: root,
        encoding: 'utf8',
        timeout: 10000,
      }).trim()
    }

    try {
      const [sum] = snippets('getting-started/quick-start')
      writeFileSync(join(root, 'sum.threadly.ts'), sum!)
      expect(run('--import', '@threadlyjs/compiler/register', 'sum.threadly.ts')).toBe('[ 8, 30 ]')

      const [worker, host] = snippets('getting-started/registered-workers')
      writeFileSync(join(root, 'worker.mjs'), worker!)
      writeFileSync(join(root, 'main.mjs'), host!)
      expect(run('main.mjs')).toBe('8')

      const [pool] = snippets('api/pool')
      writeFileSync(join(root, 'pool.mts'), pool!)
      expect(run('pool.mts')).toBe('8 0')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  35000,
)
