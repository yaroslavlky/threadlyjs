import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { clean } from './requests.js'

// Resolvers can preserve symlinks. Virtual modules without a backing file
// still have a resolved ID, but no filesystem identity to compare.
export function hostMatcher(host: string) {
  const file = statSync(host, { bigint: true, throwIfNoEntry: false })
  const results = new Map<string, boolean>([[host, true]])
  return (id: string | undefined) => {
    if (!id || !isAbsolute(id)) return false
    const path = clean(id)
    const known = results.get(path)
    if (known !== undefined) return known
    if (!file?.ino) return false
    const candidate = statSync(path, { bigint: true, throwIfNoEntry: false })
    const same = candidate?.ino === file.ino && candidate.dev === file.dev
    results.set(path, same)
    return same
  }
}
