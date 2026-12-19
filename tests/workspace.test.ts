import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { siteLocation } from '../apps/docs/src/site'

test.each([
  ['threadly', 'threadly'],
  ['core', '@threadly/core'],
  ['runtime', '@threadly/runtime'],
  ['react', '@threadly/react'],
  ['memory', '@threadly/memory'],
  ['compiler', '@threadly/compiler'],
  ['unplugin', 'unplugin-threadly'],
])('%s retains its private ESM package boundary', (folder, name) => {
  const manifest = JSON.parse(readFileSync('packages/' + folder + '/package.json', 'utf8'))
  expect(manifest).toMatchObject({ name, private: true, type: 'module' })
  if (['threadly', 'core', 'runtime', 'memory', 'react'].includes(folder)) {
    const deps = {
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    }
    expect(Object.keys(deps)).not.toContain('@threadly/compiler')
    expect(Object.keys(deps)).not.toContain('unplugin-threadly')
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
