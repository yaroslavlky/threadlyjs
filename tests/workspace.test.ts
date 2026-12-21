import { readFileSync } from 'node:fs'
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

  if (!['compiler', 'unplugin'].includes(folder)) {
    const deps = {
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    }
    expect(Object.keys(deps)).not.toContain('@threadlyjs/compiler')
    expect(Object.keys(deps)).not.toContain('@threadlyjs/unplugin')
  }
})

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
