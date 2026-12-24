import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

// Review new exports before committing to compatibility for application code.
const application = [
  'entry',
  'thread',
  'taskSignal',
  'transferResult',
  'register',
  'pool',
  'shutdown',
  'parallel',
  'capabilities',
  'atomic',
  'shared',
  'watch',
  'mutex',
  'MutexPoisonedError',
  'ThreadlyError',
  'Entry',
  'Task',
  'Pool',
  'PoolStats',
  'PoolOptions',
  'RunOptions',
  'ParallelOptions',
  'WorkerSource',
  'Shared',
  'SharedJson',
  'Mutex',
  'ThreadlyErrorCode',
]
const experimental = [
  'actor',
  'Remote',
  'barrier',
  'Barrier',
  'channel',
  'Channel',
  'fixed',
  'Fixed',
  'FixedSchema',
  'SharedHandle',
  'SharedRoot',
  'SharedOptions',
  'TransactionOptions',
]
const compilerBindings = ['bindTask', 'bindActor', 'expose']

test('public exports retain JSDoc in the built declarations', () => {
  const entries = globSync('packages/*/package.json').flatMap((path) => {
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    const targets: (string | { types: string })[] = Object.values(manifest.exports)
    return targets.flatMap((target) =>
      typeof target === 'string' ? [] : [join(dirname(path), target.types)],
    )
  })
  expect(entries.length).toBeGreaterThan(0)

  const program = ts.createProgram(entries, { module: ts.ModuleKind.NodeNext, types: [] })
  const checker = program.getTypeChecker()

  for (const path of entries) {
    const file = program.getSourceFile(path)
    if (!file) throw new Error(`Missing declarations for ${path}`)
    const module = checker.getSymbolAtLocation(file)
    if (!module) throw new Error(`Expected an ESM declaration in ${path}`)

    const exports = checker.getExportsOfModule(module)
    const core = path === join('packages', 'core', 'dist', 'index.d.mts')
    if (core) {
      expect(exports.map((entry) => entry.name).sort()).toEqual(
        [...application, ...experimental, ...compilerBindings].sort(),
      )
    }

    for (const entry of exports) {
      const symbol = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry
      expect(symbol.getDocumentationComment(checker), `${path} · ${entry.name}`).not.toHaveLength(0)
      if (core && experimental.includes(entry.name)) {
        expect(
          symbol.getJsDocTags(checker).map((tag) => tag.name),
          entry.name,
        ).toContain('experimental')
      }
    }
  }
})
