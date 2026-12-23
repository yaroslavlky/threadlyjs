import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import threadly from '@threadlyjs/unplugin/rolldown'
import { rolldown } from 'rolldown'
import { expect, test } from 'vitest'

const source = `
import { thread, shutdown } from '@threadlyjs/core'
import { isMainThread } from 'node:worker_threads'

const count = (limit: number) => {
  let total = 0
  for (let i = 0; i < limit; i++) {
    total += i
  }
  return total
}

const countThreaded = thread((limit: number) => count(limit))

const scale = 2
function measure(limit: number) {
  return { total: scale * count(limit), isMainThread }
}

export const direct = thread(count)
export const measured = thread(measure)
export { count, countThreaded, shutdown }
`

test('Rolldown runs a same-module helper on both the host and a Node worker', async () => {
  const root = await mkdtemp(resolve('tests/.rolldown-'))
  try {
    const input = join(root, 'app.ts')
    await writeFile(input, source)
    const bundle = await rolldown({
      input,
      platform: 'node',
      external: ['@threadlyjs/core', 'node:worker_threads'],
      plugins: [threadly()],
    })
    try {
      await bundle.write({ dir: root, format: 'es', entryFileNames: '[name].mjs' })
    } finally {
      await bundle.close()
    }

    const app = await import(pathToFileURL(join(root, 'app.mjs')).href)
    try {
      expect(app.count(5)).toBe(10)
      expect(await app.countThreaded(5)).toBe(10)
      expect(await app.direct(5)).toBe(10)
      expect(await app.measured(5)).toEqual({ total: 20, isMainThread: false })
    } finally {
      await app.shutdown()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
