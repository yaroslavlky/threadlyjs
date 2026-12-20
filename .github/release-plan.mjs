import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import process from 'node:process'

export function releaseChannel(version, requested, tagged) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/.exec(version)
  if (!match || match.slice(1).some((part) => /^0\d/.test(part)))
    throw new Error(`Unsupported release version ${version}`)

  if (requested === 'verify') return 'verify'
  const channel = match[4] ? 'next' : 'latest'
  if (requested && requested !== channel) {
    throw new Error(`Version ${version} requires the ${channel} channel`)
  }
  return tagged ? 'skip' : channel
}

if (import.meta.main) {
  const { version } = JSON.parse(readFileSync('packages/core/package.json', 'utf8'))
  const tag = `v${version}`
  const tagged = execFileSync('git', ['tag', '--list', tag], { encoding: 'utf8' }).trim() === tag
  const channel = releaseChannel(version, process.env.CHANNEL, tagged)
  appendFileSync(process.env.GITHUB_OUTPUT, `channel=${channel}\nversion=${version}\n`)
  process.stdout.write(`${tag} → ${channel}\n`)
}
