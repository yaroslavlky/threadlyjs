import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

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

    for (const entry of checker.getExportsOfModule(module)) {
      const symbol = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry
      expect(symbol.getDocumentationComment(checker), `${path} · ${entry.name}`).not.toHaveLength(0)
    }
  }
})
