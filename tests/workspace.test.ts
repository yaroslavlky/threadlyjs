import { globSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { siteLocation } from '../apps/docs/src/site'

const packages = [
  'core',
  'scheduler',
  'runtime',
  'react',
  'memory',
  'compiler',
  'unplugin',
  'browser',
]
const version = JSON.parse(readFileSync('packages/core/package.json', 'utf8')).version
const buildPackages = ['compiler', 'unplugin']
const buildImports =
  /^(?:@threadlyjs\/(?:compiler|unplugin)|@babel|@rspack\/core|unplugin|esbuild|rolldown|rollup|vite|webpack)(?:\/|$)/

test('only the listed libraries share a public release', () => {
  for (const path of ['package.json', 'apps/docs/package.json']) {
    expect(JSON.parse(readFileSync(path, 'utf8')).private).toBe(true)
  }

  const config = JSON.parse(readFileSync('.changeset/config.json', 'utf8'))
  expect(config.access).toBe('public')
  expect(config.fixed).toEqual([
    expect.arrayContaining(packages.map((name) => `@threadlyjs/${name}`)),
  ])
  expect(config.fixed[0]).toHaveLength(packages.length)
})

test.each(packages)('%s retains its public ESM package boundary', (folder) => {
  const manifest = JSON.parse(readFileSync(`packages/${folder}/package.json`, 'utf8'))
  expect(manifest.private).toBeFalsy()
  expect(manifest).toMatchObject({
    name: `@threadlyjs/${folder}`,
    version,
    type: 'module',
    license: 'MIT',
    repository: { directory: `packages/${folder}` },
    publishConfig: {
      access: 'public',
      tag: version.includes('-') ? 'next' : 'latest',
      registry: 'https://registry.npmjs.org/',
    },
  })

  if (!buildPackages.includes(folder)) {
    const deps = {
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    }
    expect(Object.keys(deps)).not.toContain('@threadlyjs/compiler')
    expect(Object.keys(deps)).not.toContain('@threadlyjs/unplugin')
  }
})

test.each(packages.filter((folder) => !buildPackages.includes(folder)))(
  '%s source does not import compiler or bundler code',
  (folder) => {
    const src = join('packages', folder, 'src')
    const files = globSync('**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', { cwd: src })
    expect(files.length).toBeGreaterThan(0)

    for (const file of files) {
      const path = join(src, file)
      const { importedFiles } = ts.preProcessFile(readFileSync(path, 'utf8'), true, true)
      for (const { fileName: specifier } of importedFiles) {
        const [targetFolder] = relative('packages', resolve(dirname(path), specifier)).split(sep)
        const fromBuildPackage =
          specifier.startsWith('.') && buildPackages.some((folder) => folder === targetFolder)
        expect(fromBuildPackage || buildImports.test(specifier), `${path}: ${specifier}`).toBe(
          false,
        )
      }
    }
  },
)

test('Pages project and user sites resolve to different paths', () => {
  expect(siteLocation('Owner/threadly')).toEqual({
    site: 'https://owner.github.io',
    base: '/threadly/',
  })
  expect(siteLocation('Owner/owner.github.io').base).toBe('/')
})

test('a configured docs URL replaces the repository origin and base', () => {
  expect(siteLocation('Owner/threadly', 'https://docs.example.org')).toEqual({
    site: 'https://docs.example.org',
    base: '/',
  })
  expect(siteLocation('Owner/threadly', 'https://docs.example.org/guide').base).toBe('/guide/')
})
