import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'

test('packed ESM exports resolve and a Node-only consumer runs without workspace aliases', () => {
  const root = mkdtempSync(join(tmpdir(), 'threadly-consumer-'))
  try {
    execFileSync('pnpm', [
      '--recursive',
      '--filter',
      './packages/*',
      'pack',
      '--pack-destination',
      root,
    ])
    const archives = readdirSync(root).filter((name) => name.endsWith('.tgz'))
    expect(archives).toHaveLength(8)
    expect(archives).toContainEqual(expect.stringMatching(/^threadlyjs-browser-.*\.tgz$/))

    for (const archive of archives) {
      const path = join(root, archive)
      const manifest = JSON.parse(
        execFileSync('tar', ['-xOf', path, 'package/package.json'], { encoding: 'utf8' }),
      )
      expect(manifest.private).toBeFalsy()
      expect(manifest.license).toBe('MIT')
      for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
        if (name.startsWith('@threadlyjs/')) expect(version).toBe(manifest.version)
      }
      expect(JSON.stringify(manifest.dependencies ?? {})).not.toContain('workspace:')
      const folder = join(root, 'node_modules', manifest.name)
      mkdirSync(folder, { recursive: true })
      execFileSync('tar', ['-xf', path, '--strip-components=1', '-C', folder])
      expect(existsSync(join(folder, 'LICENSE'))).toBe(true)
      if (manifest.name === '@threadlyjs/compiler') {
        expect(existsSync(join(folder, manifest.bin.threadly))).toBe(true)
      }
      const targets = Object.values(manifest.exports).flatMap((v) =>
        typeof v === 'string' ? [v] : Object.values(v as Record<string, string>),
      )
      for (const target of targets) expect(existsSync(join(folder, target)), target).toBe(true)
    }

    writeFileSync(
      join(root, 'worker.mjs'),
      `import { register } from '@threadlyjs/core'

register({
  add: (a, b) => a + b,
  append: ({ state }) => {
    state.items.push(3)
    return state.items
  },
})
`,
    )
    writeFileSync(
      join(root, 'host.mts'),
      `import { atomic, entry, fixed, pool, shared, shutdown, thread } from '@threadlyjs/core'

const source = new URL('./worker.mjs', import.meta.url)
const add = thread(entry<(x: number, y: number) => number>(source, 'add'))
const workers = pool({ size: 1 })

try {
  const result: number = await add(2, 3)
  if (result !== 5) throw new Error('incorrect result')
  const controlled: number = await add.run([3, 5], { timeoutMs: 5000 })
  const custom: number = await workers.run(add, [5, 8])
  if (controlled !== 8 || custom !== 13) throw new Error('incorrect task binding')
  const state = shared({ count: 0.5, ready: false, items: [1, 2] })
  try {
    const append = entry<(data: {state: typeof state}) => typeof state.items>(source, 'append')
    const items = await workers.run(append, [{state}])
    const snapshot: number[] = shared.snapshot(items)
    if (items !== state.items || snapshot[2] !== 3) throw new Error('graph handoff failed')
    atomic.add(state, 'count', 0.25)
    await shared.transaction(state, draft => { draft.ready = true })
    const record = fixed({ hits: 'i32', temperature: 'f64' })
    atomic.add(record, 'hits', 1)
    if (false) {
      // @ts-expect-error Only numeric graph fields are accepted.
      atomic.add(state, 'ready', 1)
      // @ts-expect-error Native fixed atomics require i32.
      atomic.add(record, 'temperature', 1)
      // @ts-expect-error Only the root can close a graph.
      await shared.close(items)
    }
  } finally {
    await shared.close(state)
  }
  if (false) {
    // @ts-expect-error Both numeric arguments are required.
    await workers.run(add, [3])
    // @ts-expect-error Options cannot replace a positional argument.
    await add.run([1, { timeoutMs: 50 }])
    // @ts-expect-error A plain function has no worker registration.
    await workers.run((n: number) => n, [1])
  }
} finally {
  await Promise.all([workers.close(), shutdown()])
}
`,
    )
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'NodeNext',
          target: 'ES2024',
          lib: ['ES2024'],
          types: ['node'],
          typeRoots: [resolve('node_modules/@types')],
        },
      }),
    )
    execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', root], {
      cwd: root,
      stdio: 'inherit',
    })
    execFileSync(process.execPath, ['host.mts'], { cwd: root, timeout: 10000 })

    writeFileSync(
      join(root, 'browser-worker.mts'),
      `import { serveBrowser } from '@threadlyjs/browser'

serveBrowser<string, string | null>(async ({ document }, selector) => {
  const element = document.querySelector(selector)

  return element?.textContent ?? null
})
`,
    )
    writeFileSync(
      join(root, 'tsconfig.worker.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { lib: ['ES2024', 'WebWorker'], types: [] },
        files: ['browser-worker.mts'],
      }),
    )

    execFileSync(
      process.execPath,
      [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.worker.json'],
      { cwd: root, stdio: 'inherit' },
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 45000)
