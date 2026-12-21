import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { releaseChannel } from '../../.github/release-plan.mjs'

test('all fixed packages use the core release version and npm channel', () => {
  const { fixed } = JSON.parse(readFileSync('.changeset/config.json', 'utf8'))
  const { version } = JSON.parse(readFileSync('packages/core/package.json', 'utf8'))
  const channel = releaseChannel(version, '', false)

  expect(fixed[0]).toContain('@threadlyjs/browser')

  for (const name of fixed[0]) {
    const path = name.replace('@threadlyjs/', 'packages/') + '/package.json'
    const manifest = JSON.parse(readFileSync(path, 'utf8'))

    expect(manifest, path).toMatchObject({
      name,
      version,
      publishConfig: { access: 'public', tag: channel },
    })
  }
})

test.each([
  ['0.1.0', 'latest'],
  ['1.2.3-alpha.0', 'next'],
  ['1.2.3-beta.1', 'next'],
  ['1.2.3-rc.12', 'next'],
])('a push selects the npm channel for %s and skips existing tags', (version, channel) => {
  expect(releaseChannel(version, '', false)).toBe(channel)
  expect(releaseChannel(version, '', true)).toBe('skip')
  expect(releaseChannel(version, channel, false)).toBe(channel)
})

test('manual verification never publishes, even for an untagged version', () => {
  expect(releaseChannel('0.1.0', 'verify', false)).toBe('verify')
  expect(releaseChannel('0.1.0', 'verify', true)).toBe('verify')
})

test('invalid versions and mismatched channels fail before publishing', () => {
  expect(() => releaseChannel('0.1.0', 'next', false)).toThrow('latest')
  expect(() => releaseChannel('0.1.0-rc.1', 'latest', false)).toThrow('next')
  for (const version of ['0.1', '1.0.0-dev.1', '1.0.0-rc.01', '0.1.0\nchannel=next']) {
    expect(() => releaseChannel(version, '', false)).toThrow('Unsupported')
  }
})
